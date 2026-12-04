import '@penpot/plugin-styles/styles.css';
import './style.css';

// ---------------------------------------------------------------------------
// Types mirrored from plugin.ts (no shared module since plugin runs isolated)
// ---------------------------------------------------------------------------

type SlotInfo = { id: string; name: string; filled: boolean };
type ChildInfo = { id: string; name: string };
type ShapeInfo = {
  id: string;
  name: string;
  shapeType: string;
  isSlotInstance: boolean;
  children: ChildInfo[];
};
type TemplateDef = {
  id: string;
  name: string;
  frameWidth: number;
  frameHeight: number;
  slots: { slotName: string; relX: number; relY: number; width: number; height: number }[];
};
type PluginMsg = { type: string; payload?: unknown };

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let currentFrameId = '';
let currentChildren: ChildInfo[] = [];
let currentInstanceId = '';
let currentInstanceSlots: SlotInfo[] = [];

// ---------------------------------------------------------------------------
// Theme
// ---------------------------------------------------------------------------

const params = new URLSearchParams(window.location.search);
applyTheme(params.get('theme') ?? 'light');

function applyTheme(theme: string) {
  document.documentElement.setAttribute('data-theme', theme);
}

// ---------------------------------------------------------------------------
// Messaging
// ---------------------------------------------------------------------------

function send(type: string, payload?: unknown) {
  parent.postMessage({ type, payload } as PluginMsg, '*');
}

window.addEventListener('message', (event: MessageEvent<PluginMsg>) => {
  if (event.source !== window.parent) return;
  const { type, payload } = event.data;

  switch (type) {
    case 'theme':
      applyTheme(payload as string);
      break;

    case 'templates':
      renderTemplates(payload as TemplateDef[]);
      break;

    case 'template-saved':
      showToast('Template saved!');
      resetDefineForm();
      break;

    case 'selection':
      handleSelection(payload as ShapeInfo[]);
      break;

    case 'instance-created':
      showToast(`Instance created`);
      break;

    case 'instance-slots':
      handleInstanceSlots(payload as { instanceId: string; name: string; slots: SlotInfo[] });
      break;

    case 'slot-filled':
      handleSlotFilled((payload as { slotId: string }).slotId);
      break;

    case 'error':
      showToast(payload as string, true);
      break;
  }
});

// ---------------------------------------------------------------------------
// Tab navigation
// ---------------------------------------------------------------------------

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const target = (btn as HTMLElement).dataset.tab!;
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
    btn.classList.add('active');
    document.getElementById(`tab-${target}`)?.classList.add('active');
  });
});

// ---------------------------------------------------------------------------
// Templates tab
// ---------------------------------------------------------------------------

document.getElementById('btn-refresh-templates')!.addEventListener('click', () => {
  send('get-templates');
});

send('get-templates');

function renderTemplates(templates: TemplateDef[]) {
  const container = document.getElementById('templates-list')!;
  if (!templates.length) {
    container.innerHTML = `<p class="empty-state">No templates yet.<br/>Use the <strong>Define</strong> tab to create one.</p>`;
    return;
  }
  container.innerHTML = templates.map((t) => `
    <div class="template-item" data-id="${t.id}">
      <div class="template-info">
        <span class="template-name">${esc(t.name)}</span>
        <span class="template-meta">${t.slots.length} slot${t.slots.length !== 1 ? 's' : ''} · ${t.frameWidth}×${t.frameHeight}</span>
      </div>
      <div class="template-actions">
        <button class="btn-secondary btn-sm btn-create-instance" data-id="${t.id}">Create instance</button>
        <button class="btn-icon btn-delete-template" data-id="${t.id}" title="Delete template">×</button>
      </div>
    </div>
  `).join('');

  container.querySelectorAll('.btn-create-instance').forEach((btn) => {
    btn.addEventListener('click', () => {
      send('create-instance', { templateId: (btn as HTMLElement).dataset.id });
    });
  });

  container.querySelectorAll('.btn-delete-template').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (confirm(`Delete template "${templates.find(t => t.id === (btn as HTMLElement).dataset.id)?.name}"?`)) {
        send('delete-template', { templateId: (btn as HTMLElement).dataset.id });
      }
    });
  });
}

// ---------------------------------------------------------------------------
// Define tab
// ---------------------------------------------------------------------------

document.getElementById('btn-get-selection')!.addEventListener('click', () => {
  send('get-selection');
});

function handleSelection(shapes: ShapeInfo[]) {
  const defineEmpty = document.getElementById('define-empty')!;
  const defineForm = document.getElementById('define-form')!;

  if (!shapes.length) {
    defineEmpty.textContent = 'Nothing selected. Select a frame on the canvas.';
    defineEmpty.classList.remove('hidden');
    defineForm.classList.add('hidden');
    return;
  }

  const shape = shapes[0];

  // If the selection is a slot instance, switch to Fill tab automatically
  if (shape.isSlotInstance) {
    activateFillTab(shape);
    return;
  }

  currentFrameId = shape.id;
  currentChildren = shape.children;

  defineEmpty.classList.add('hidden');
  defineForm.classList.remove('hidden');

  (document.getElementById('selected-frame-name') as HTMLElement).textContent = shape.name;
  renderChildrenList(shape.children);
}

function renderChildrenList(children: ChildInfo[]) {
  const list = document.getElementById('children-list')!;
  if (!children.length) {
    list.innerHTML = `<p class="hint">This frame has no children. Add sub-frames inside it to use as slots.</p>`;
    return;
  }
  list.innerHTML = children.map((c) => `
    <label class="child-row">
      <input type="checkbox" class="child-check" data-id="${c.id}" />
      <span class="child-name">${esc(c.name)}</span>
      <input type="text" class="form-input slot-name-input" data-id="${c.id}"
             placeholder="slot name" style="display:none" />
    </label>
  `).join('');

  list.querySelectorAll<HTMLInputElement>('.child-check').forEach((check) => {
    check.addEventListener('change', () => {
      const nameInput = list.querySelector<HTMLInputElement>(`.slot-name-input[data-id="${check.dataset.id}"]`)!;
      nameInput.style.display = check.checked ? 'block' : 'none';
      if (check.checked && !nameInput.value) {
        const child = currentChildren.find((c) => c.id === check.dataset.id);
        nameInput.value = child?.name ?? '';
      }
    });
  });
}

document.getElementById('btn-save-template')!.addEventListener('click', () => {
  const name = (document.getElementById('input-template-name') as HTMLInputElement).value.trim();
  if (!name) { showToast('Enter a template name', true); return; }
  if (!currentFrameId) { showToast('No frame selected', true); return; }

  const list = document.getElementById('children-list')!;
  const slots: { childId: string; slotName: string }[] = [];

  list.querySelectorAll<HTMLInputElement>('.child-check:checked').forEach((check) => {
    const nameInput = list.querySelector<HTMLInputElement>(`.slot-name-input[data-id="${check.dataset.id}"]`);
    const slotName = (nameInput?.value ?? '').trim() || check.dataset.id!;
    slots.push({ childId: check.dataset.id!, slotName });
  });

  if (!slots.length) { showToast('Check at least one child to use as a slot', true); return; }

  send('define-template', { frameId: currentFrameId, name, slots });
});

function resetDefineForm() {
  (document.getElementById('input-template-name') as HTMLInputElement).value = '';
  document.getElementById('define-empty')!.textContent = 'Select a frame on the canvas, then click Get selection.';
  document.getElementById('define-empty')!.classList.remove('hidden');
  document.getElementById('define-form')!.classList.add('hidden');
  currentFrameId = '';
  currentChildren = [];
}

// ---------------------------------------------------------------------------
// Fill Slots tab
// ---------------------------------------------------------------------------

document.getElementById('btn-get-instance')!.addEventListener('click', () => {
  send('get-selection');
});

function activateFillTab(shape: ShapeInfo) {
  document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
  document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
  document.querySelector<HTMLElement>('.tab-btn[data-tab="fill"]')?.classList.add('active');
  document.getElementById('tab-fill')?.classList.add('active');

  currentInstanceId = shape.id;
  document.getElementById('fill-empty')!.classList.add('hidden');
  document.getElementById('fill-panel')!.classList.remove('hidden');
  (document.getElementById('instance-name') as HTMLElement).textContent = shape.name;
  document.getElementById('slots-list')!.innerHTML = '<p class="hint">Loading slots…</p>';
  send('get-instance-slots', { instanceId: shape.id });
}

function handleInstanceSlots(data: { instanceId: string; name: string; slots: SlotInfo[] }) {
  currentInstanceId = data.instanceId;
  currentInstanceSlots = data.slots;

  document.getElementById('fill-empty')!.classList.add('hidden');
  document.getElementById('fill-panel')!.classList.remove('hidden');
  (document.getElementById('instance-name') as HTMLElement).textContent = data.name;

  const list = document.getElementById('slots-list')!;
  if (!data.slots.length) {
    list.innerHTML = `<p class="hint">No slot children found in this instance.</p>`;
    return;
  }

  list.innerHTML = data.slots.map((slot) => `
    <div class="slot-item" data-id="${slot.id}">
      <div class="slot-info">
        <span class="slot-dot ${slot.filled ? 'slot-dot--filled' : ''}"></span>
        <span class="slot-name">${esc(slot.name)}</span>
        <span class="slot-status">${slot.filled ? 'filled' : 'empty'}</span>
      </div>
      <button class="btn-secondary btn-sm btn-fill-slot" data-id="${slot.id}">Fill</button>
    </div>
  `).join('');

  list.querySelectorAll('.btn-fill-slot').forEach((btn) => {
    btn.addEventListener('click', () => {
      send('fill-slot', { slotId: (btn as HTMLElement).dataset.id });
    });
  });
}

function handleSlotFilled(slotId: string) {
  const slot = currentInstanceSlots.find((s) => s.id === slotId);
  if (slot) slot.filled = true;

  const item = document.querySelector<HTMLElement>(`.slot-item[data-id="${slotId}"]`);
  if (item) {
    item.querySelector('.slot-dot')?.classList.add('slot-dot--filled');
    const status = item.querySelector('.slot-status');
    if (status) status.textContent = 'filled';
  }

  showToast('Slot filled!');
}

// ---------------------------------------------------------------------------
// Utility
// ---------------------------------------------------------------------------

function esc(str: string) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

function showToast(message: string, isError = false) {
  const toast = document.getElementById('toast')!;
  toast.textContent = message;
  toast.className = `toast${isError ? ' toast--error' : ''}`;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.add('hidden'), 3000);
}

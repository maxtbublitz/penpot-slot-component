penpot.ui.open('Slot Components', `?theme=${penpot.theme}`, {
  width: 320,
  height: 500,
});

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

type SlotDef = {
  slotName: string;
  relX: number;
  relY: number;
  width: number;
  height: number;
};

type TemplateDef = {
  id: string;
  name: string;
  frameWidth: number;
  frameHeight: number;
  slots: SlotDef[];
};

type PluginMessage = {
  type: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  payload?: any;
};

// ---------------------------------------------------------------------------
// Template registry (stored as pluginData on the current page)
// ---------------------------------------------------------------------------

function readTemplates(): TemplateDef[] {
  const raw = penpot.currentPage?.getPluginData('slot-templates');
  if (!raw) return [];
  try { return JSON.parse(raw) as TemplateDef[]; } catch { return []; }
}

function writeTemplates(templates: TemplateDef[]): void {
  penpot.currentPage?.setPluginData('slot-templates', JSON.stringify(templates));
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function reply(type: string, payload?: unknown): void {
  penpot.ui.sendMessage({ type, payload } as PluginMessage);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function shapeChildren(shape: any): any[] {
  return Array.isArray(shape?.children) ? shape.children : [];
}

// ---------------------------------------------------------------------------
// Message handler
// ---------------------------------------------------------------------------

penpot.ui.onMessage<PluginMessage>((msg) => {
  switch (msg.type) {

    // ---- Templates list ----
    case 'get-templates': {
      reply('templates', readTemplates());
      break;
    }

    // ---- Current selection (used by Define and Fill tabs) ----
    case 'get-selection': {
      const sel = penpot.selection;
      const shapes = sel.map((s) => ({
        id: s.id,
        name: s.name,
        shapeType: s.type,
        isSlotInstance: !!s.getPluginData('slot-instance'),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        children: shapeChildren(s as any).map((c: any) => ({
          id: c.id,
          name: c.name,
        })),
      }));
      reply('selection', shapes);
      break;
    }

    // ---- Define a template from a selected frame ----
    case 'define-template': {
      const { frameId, name, slots } = msg.payload as {
        frameId: string;
        name: string;
        slots: { childId: string; slotName: string }[];
      };

      const frame = penpot.currentPage?.getShapeById(frameId);
      if (!frame) { reply('error', 'Frame not found'); return; }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const frameAny = frame as any;

      const slotDefs: SlotDef[] = slots.map((s) => {
        const child = penpot.currentPage?.getShapeById(s.childId);
        // Store relative position inside the parent frame
        const relX = (child?.x ?? 0) - frame.x;
        const relY = (child?.y ?? 0) - frame.y;
        // Tag the child as a slot so it's visually annotated
        child?.setPluginData('slot', JSON.stringify({ name: s.slotName }));
        if (child) child.name = `[slot] ${s.slotName}`;
        return {
          slotName: s.slotName,
          relX,
          relY,
          width: child?.width ?? 100,
          height: child?.height ?? 100,
        };
      });

      frame.setPluginData('slot-template', JSON.stringify({ name }));

      const tpl: TemplateDef = {
        id: frameId,
        name,
        frameWidth: frameAny.width ?? 400,
        frameHeight: frameAny.height ?? 300,
        slots: slotDefs,
      };

      const templates = readTemplates();
      const idx = templates.findIndex((t) => t.id === frameId);
      if (idx >= 0) templates[idx] = tpl;
      else templates.push(tpl);
      writeTemplates(templates);

      reply('template-saved', tpl);
      reply('templates', templates);
      break;
    }

    // ---- Delete a template ----
    case 'delete-template': {
      const { templateId } = msg.payload as { templateId: string };
      const templates = readTemplates().filter((t) => t.id !== templateId);
      writeTemplates(templates);
      reply('templates', templates);
      break;
    }

    // ---- Create a new instance of a template ----
    case 'create-instance': {
      const { templateId } = msg.payload as { templateId: string };
      const tpl = readTemplates().find((t) => t.id === templateId);
      if (!tpl) { reply('error', 'Template not found'); return; }

      const center = penpot.viewport.center;
      const board = penpot.createBoard();
      board.name = `${tpl.name} [instance]`;
      board.resize(tpl.frameWidth, tpl.frameHeight);
      board.x = center.x - tpl.frameWidth / 2;
      board.y = center.y - tpl.frameHeight / 2;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      (board as any).fills = [];

      for (const slot of tpl.slots) {
        const slotBoard = penpot.createBoard();
        slotBoard.name = `[slot] ${slot.slotName}`;
        slotBoard.resize(slot.width, slot.height);
        // Purple tinted fill to indicate an empty slot placeholder
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        (slotBoard as any).fills = [{ fillOpacity: 0.1, fillColor: '#7C3AED' }];
        slotBoard.setPluginData('slot', JSON.stringify({ name: slot.slotName, filled: false }));
        board.appendChild(slotBoard);
        // Set position relative to the parent board (after appendChild coords are local)
        slotBoard.x = slot.relX;
        slotBoard.y = slot.relY;
      }

      board.setPluginData('slot-instance', JSON.stringify({ templateId, name: tpl.name }));
      reply('instance-created', { id: board.id, name: board.name });
      break;
    }

    // ---- Get the slots of a selected instance ----
    case 'get-instance-slots': {
      const { instanceId } = msg.payload as { instanceId: string };
      const instance = penpot.currentPage?.getShapeById(instanceId);
      if (!instance) { reply('error', 'Shape not found'); return; }

      const instRaw = instance.getPluginData('slot-instance');
      if (!instRaw) { reply('error', 'Selected shape is not a slot instance'); return; }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const slots = shapeChildren(instance as any)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .filter((c: any) => c.getPluginData('slot'))
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .map((c: any) => {
          const slotData = JSON.parse(c.getPluginData('slot') ?? '{}');
          return {
            id: c.id,
            name: slotData.name ?? c.name,
            filled: slotData.filled ?? false,
          };
        });

      const instData = JSON.parse(instRaw);
      reply('instance-slots', { instanceId, name: instData.name, slots });
      break;
    }

    // ---- Fill a slot with the currently selected content ----
    case 'fill-slot': {
      const { slotId } = msg.payload as { slotId: string };
      const contentShapes = penpot.selection;

      if (!contentShapes.length) {
        reply('error', 'Select the content you want to place in the slot first, then click Fill');
        return;
      }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const slotFrame = penpot.currentPage?.getShapeById(slotId) as any;
      if (!slotFrame) { reply('error', 'Slot frame not found'); return; }

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const content = contentShapes[0] as any;
      slotFrame.appendChild(content);
      content.x = 0;
      content.y = 0;
      content.resize(slotFrame.width, slotFrame.height);

      const slotData = JSON.parse(slotFrame.getPluginData('slot') ?? '{}');
      slotData.filled = true;
      slotFrame.setPluginData('slot', JSON.stringify(slotData));
      slotFrame.fills = [];

      reply('slot-filled', { slotId });
      break;
    }
  }
});

penpot.on('themechange', (theme) => {
  reply('theme', theme);
});

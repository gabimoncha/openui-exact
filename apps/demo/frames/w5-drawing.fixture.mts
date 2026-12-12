// Answers the W5 drawing frame's `openuiView` with the whole drawing page, ended.
import { createOpenUIBridge, defaultLibrary } from 'openui-exact/renderer';
import type { TypeScriptSources } from '../app.contract.d.ts';
import { DRAWING_PROGRAM } from './w5-programs.ts';

const bridge = createOpenUIBridge({ library: defaultLibrary });

export default {
  openuiAct: bridge.sources.openuiAct,
  openuiView: ([message]) => bridge.view(message, DRAWING_PROGRAM, true),
} satisfies Partial<TypeScriptSources>;

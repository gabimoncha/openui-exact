// Answers the W5 data frame's `openuiView` with the whole data page, ended.
import { createOpenUIBridge, defaultLibrary } from 'openui-exact/renderer';
import type { TypeScriptSources } from '../app.contract.d.ts';
import { DATA_PROGRAM } from './w5-programs.ts';

const bridge = createOpenUIBridge({ library: defaultLibrary });

export default {
  openuiView: ([message]) => bridge.view(message, DATA_PROGRAM, true),
} satisfies Partial<TypeScriptSources>;

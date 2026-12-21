import type { TypeScriptSources } from './app.contract';
import { renderOpenUI } from '../../packages/openui-exact-ibex/runtime.ts';

export const grants = `clock
crypto.random`;

export const openui: TypeScriptSources['openui'] = (
  library,
  message,
  text,
  done,
  base,
  checkpoint,
  node,
  kind,
  value,
) => renderOpenUI(library, message, text, done, base, checkpoint, node, kind, value);

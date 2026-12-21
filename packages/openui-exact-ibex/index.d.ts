import type { OpenUIView, OpenUIAck } from '../openui-exact/src/schema';

export type Reply = { ui: OpenUIView; checkpoint: string; ack: OpenUIAck };
export type { OpenUIView, OpenUIAck };
export declare function renderOpenUI(
  library: string,
  message: string,
  text: string,
  done: boolean,
  base: string,
  checkpoint: string,
  node: string,
  kind: string,
  value: string,
): Promise<Reply>;
export declare function createIbexRenderer(options?: {
  tools?: (name: string, args: Record<string, unknown>) => Promise<unknown>;
  now?: () => number;
  verify?: boolean;
}): typeof renderOpenUI;

export declare function renderNativeOpenUI(...args: Parameters<typeof renderOpenUI>): Promise<
  Reply & {
    ui: {
      svg: (OpenUIView['svg'][number] & { payload: string })[];
      chart: (OpenUIView['chart'][number] & { plot: string })[];
    };
  }
>;
export declare function createNativeIbexRenderer(
  options?: Parameters<typeof createIbexRenderer>[0],
): typeof renderNativeOpenUI;

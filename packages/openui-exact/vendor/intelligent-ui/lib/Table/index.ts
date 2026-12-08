// Vendored from intelligent-ui/src/lib/Table/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { TableSchema } from "./schema";

export * from "./schema";

export const Table = defineComponent({
  name: "Table",
  props: TableSchema,
  description:
    "Each row lists its cells in column order; a cell may be a component. Number columns align right.",
  component: null,
});

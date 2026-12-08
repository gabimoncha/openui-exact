// Vendored from intelligent-ui/src/lib/DatePicker/index.tsx; see UPSTREAM for the changes.
import { defineComponent } from "../../lang";
import { DatePickerSchema } from "./schema";

export * from "./schema";

export const DatePicker = defineComponent({
  name: "DatePicker",
  props: DatePickerSchema,
  description:
    'Dates, min and max are "YYYY-MM-DD". rules takes only required.',
  component: null,
});

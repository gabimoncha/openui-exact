// A LibrarySpec (prompt.md §2): the JSON a library hands the model and the
// parser. lang-core types it in TypeScript only; this schema checks a spec
// file, such as fixtures/spec/1.0/library.json or a generated
// src/library/generated/<library>.spec.json. JSON Schema bodies (`schema`,
// `params`) are checked only for being objects.
import { z } from 'zod';

const JsonSchema = z.record(z.string(), z.unknown());

const Signed = z.strictObject({ signature: z.string().min(1), description: z.string().optional() });

const Call = z.strictObject({
  description: z.string().optional(),
  params: JsonSchema,
  returns: JsonSchema.optional(),
});

export const LibrarySpecSchema = z
  .strictObject({
    id: z.string().optional(),
    version: z.string().optional(),
    root: z.string().optional(),
    components: z.record(z.string(), Signed),
    componentGroups: z
      .array(
        z.strictObject({ name: z.string(), components: z.array(z.string()), notes: z.array(z.string()).optional() }),
      )
      .optional(),
    functions: z.record(z.string(), Signed).optional(),
    actions: z.record(z.string(), Signed).optional(),
    schema: z
      .looseObject({
        $defs: z.record(z.string(), JsonSchema).optional(),
        properties: z.record(z.string(), JsonSchema).optional(),
        functions: z.record(z.string(), Call).optional(),
        actions: z.record(z.string(), Call.omit({ returns: true })).optional(),
      })
      .optional(),
  })
  .superRefine((spec, ctx) => {
    const names = Object.keys(spec.components);
    if (spec.root !== undefined && !names.includes(spec.root))
      ctx.addIssue({ code: 'custom', path: ['root'], message: `root ${spec.root} is not a component` });
    spec.componentGroups?.forEach((group, i) =>
      group.components.forEach((name, j) => {
        if (!names.includes(name))
          ctx.addIssue({
            code: 'custom',
            path: ['componentGroups', i, 'components', j],
            message: `${name} is not a component`,
          });
      }),
    );
    for (const name of names) {
      if (spec.schema?.$defs && !spec.schema.$defs[name])
        ctx.addIssue({ code: 'custom', path: ['schema', '$defs'], message: `${name} has no schema` });
    }
  })
  .describe('A LibrarySpec (OpenUI prompt.md §2)');
export type LibrarySpecFile = z.infer<typeof LibrarySpecSchema>;

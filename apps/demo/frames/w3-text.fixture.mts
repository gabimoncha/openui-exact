// The text gallery's program: every text, list and media component of the default library.
import type { TypeScriptSources } from '../app.contract.d.ts';

const program =
  String.raw`root = Col([titles, texts, mixed, small, lists, timeline, Quote("The best time to plant a tree was twenty years ago.", "Proverb"), md, Code("def area(r):\n    return 3.14159 * r * r", "python"), media], 3)
titles = Col([Title("Title 2xl", "2xl"), Title("Title lg", "lg"), Title("Title md", "md"), Title("Title sm", "sm")], 1)
texts = Col([Text("Supports **bold**, *italic*, ` +
  '`code`' +
  String.raw` and [a link](https://example.com)."), Text("Small, muted", "sm", "muted"), Text("Medium, semibold", "md", null, "semibold"), Text("Struck through", "sm", null, null, false, true), Text("1,234.50 tabular numbers", "sm", null, null, false, false, true), Text("A long paragraph cut to two lines. Hills, tiled facades and the Tagus: start in Alfama, give a day to Belém, then take the train to Sintra, where the palaces sit in the fog.", "sm", null, null, false, false, false, 2)], 2)
mixed = Col([Text([Icon("clock", "sm"), " 25 min · ", Badge("Easy", "success"), " · serves 4"], "sm"), Text([Icon("map-pin", "sm"), " São Jorge Castle"], "sm", "muted")], 2)
small = Row([Caption("A caption"), Label("A label"), Link("A link", "https://example.com"), Badge("Starred", "info", "star"), Badge("Late", "danger"), Icon("heart", "lg", "pink"), Icon("no-such-icon", "lg")], 3, "center", "start", true)
lists = Row([List(["Walking shoes", "A light jacket", "Sunscreen"]), List(["Preheat the oven", "Mix the dough", "Bake"], "number")], 4, "start")
timeline = List([ListItem("Breakfast", "Fresh bread and coffee", "8:00"), ListItem("Castle", "Tickets at the gate", "10:30"), ListItem("Lunch", null, "13:00", [Text("Grilled sardines by the river.", "sm")])], "none", true)
md = Markdown("## Day trips\n\n- **Sintra**: palaces in the fog\n- **Cascais**: beaches\n\n1. Rest an hour.\n2. Bake.\n\n> Book ahead.\n\n| Step | Time |\n| --- | ---: |\n| Rest | 60 min |")
media = Image("https://upload.wikimedia.org/wikipedia/commons/thumb/7/7b/Lisbon_%2836831596786%29_%28cropped%29.jpg/640px-Lisbon_%2836831596786%29_%28cropped%29.jpg", "Lisbon's rooftops above the Tagus", 1.6, "lg", "cover")
`;

export default {
  openuiStream: () => ({ text: program, done: true, chunks: 1 }),
} satisfies Partial<TypeScriptSources>;

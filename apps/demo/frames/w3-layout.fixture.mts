// The layout gallery's program: every layout component of the default library.
import type { TypeScriptSources } from '../app.contract.d.ts';

const program = `root = Col([Title("Layout", "xl"), rows, boxes, grid, cards, days, pops, Divider(), tabs, faq], 3)
rows = Col([Row([Badge("Start"), Spacer(), Badge("End", "success")], 2), Row([Badge("Wraps"), Badge("on"), Badge("a narrow"), Badge("window", "info")], 1, "center", "center", true)], 2)
boxes = Row([Box([Text("surface", "sm")], null, 1, 3, "surface", "lg", false, 110, 64), Box([Text("info", "sm")], null, 1, 3, "info", "lg", false, 110, 64), Box([Text("A bordered row box"), Spacer(), Badge("Right")], "row", 2, 3, null, "md", true, null, null, 1)], 2, null, null, true)
grid = Grid([Card([Title("World", "md"), Badge("42 published", "info")]), Card([Title("Tech", "md"), Badge("31 published", "purple")]), Card([Title("Sport", "md"), Badge("27 published", "success")])], 3, 140, 2)
cards = Row([Card([Title("Outline", "sm"), Text("A panel with a border.", "sm")]), Card([Title("Soft", "sm"), Text("A filled panel.", "sm")], "soft")], 2, "stretch")
days = Carousel([Card([Badge("Day 1", "info"), Text("Alfama")], "soft"), Card([Badge("Day 2", "info"), Text("Belém")], "soft"), Card([Badge("Day 3", "info"), Text("Sintra")], "soft"), Card([Badge("Day 4", "info"), Text("Cascais")], "soft")], 160, 2)
pops = Row([Text("Inflation is measured by the"), Popover("CPI", [Title("Consumer Price Index", "sm"), Caption("The average change in the prices of a basket of goods.")]), Popover(Icon("info", "sm"), [Caption("National statistics office, March release.")])], 1, null, null, true)
tabs = Tabs([TabItem("Overview", [Text("Hills, tiled facades and the Tagus.")]), TabItem("Getting there", [Text("The red metro line runs from the airport.", "sm")]), TabItem("Budget", [Text("About €120 a day.", "sm")])])
faq = Accordion([AccordionItem("Is Lisbon walkable?", [Text("Yes, but hilly.", "sm")], true), AccordionItem("Do I need cash?", [Text("Cards work almost everywhere.", "sm")])])
`;

export default {
  openuiStream: () => ({ text: program, done: true, chunks: 1, error: '' }),
} satisfies Partial<TypeScriptSources>;

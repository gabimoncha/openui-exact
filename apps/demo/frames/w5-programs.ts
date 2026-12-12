// The default-library programs the W5 gallery frames draw: Intelligent UI's
// Table, Chart and Svg examples (fixtures/upstream/openui/intelligent-ui/Examples),
// joined into one page each, with their data statements renamed apart.
// tests/w5-data-drawing.test.contract streams the data page in chunks.

export const DATA_PROGRAM = `root = Col([fruit, sales, readers, temps, energy, sizes, sources, tickets, waiting])
fruit = Table(["Fruit", "Qty", "Price", "Status"], [["Apples", 3, 1.2, Badge("In stock", "success")], ["Pears", 12, 0.85, Badge("Low", "warning")], ["Cherries", 140, 4.5, Badge("Sold out", "danger")], ["Figs", 0, 3, Text("Ask at the counter", "sm", "muted")]])
sales = Chart("bar", salesRows, "month", ["sales", "cost"])
salesRows = [{month: "Jan", sales: 30, cost: 22}, {month: "Feb", sales: 45, cost: 30}, {month: "Mar", sales: 38, cost: 28}, {month: "Apr", sales: 52, cost: 35}, {month: "May", sales: 61, cost: 40}]
readers = Chart("bar", readerRows, "day", ["web", "app", "email"], null, true, 240)
readerRows = [{day: "Mon", web: 120, app: 80, email: 30}, {day: "Tue", web: 180, app: 95, email: 25}, {day: "Wed", web: 150, app: 140, email: 40}, {day: "Thu", web: 210, app: 160, email: 35}, {day: "Fri", web: 260, app: 190, email: 50}]
temps = Chart("line", tempRows, "day", ["high", "low"])
tempRows = [{day: "Mon", high: 21, low: 12}, {day: "Tue", high: 23, low: 13}, {day: "Wed", high: 19, low: 11}, {day: "Thu", high: 25, low: 15}, {day: "Fri", high: 27, low: 16}, {day: "Sat", high: 24, low: 14}]
energy = Chart("area", energyRows, "hour", ["solar", "wind", "gas"], null, true)
energyRows = [{hour: "06", solar: 2, wind: 30, gas: 40}, {hour: "09", solar: 25, wind: 28, gas: 30}, {hour: "12", solar: 48, wind: 22, gas: 20}, {hour: "15", solar: 40, wind: 26, gas: 22}, {hour: "18", solar: 10, wind: 34, gas: 38}]
sizes = Chart("scatter", sizeRows, "height", ["weight"])
sizeRows = [{height: 150, weight: 50}, {height: 158, weight: 56}, {height: 163, weight: 61}, {height: 170, weight: 66}, {height: 172, weight: 72}, {height: 178, weight: 75}, {height: 184, weight: 83}, {height: 190, weight: 88}]
sources = Chart("pie", [{name: "Search", value: 45}, {name: "Social", value: 30}, {name: "Direct", value: 25}], null, null, "percent")
tickets = Chart("donut", [{team: "Support", open: 42}, {team: "Billing", open: 18}, {team: "Sales", open: 11}, {team: "Product", open: 7}], "team", ["open"], "number")
waiting = Chart("line", [], "day", ["visits"])
`;

export const DRAWING_PROGRAM = `root = Col([wheel, toggle, trip, Text($stop), panel, Text($note), parts, dial, anchors, loose])
$run = true
wheel = Motion(face, [{layer:1, effect:"orbit", durationMs:3000}], $run)
face = Svg([Circle(90,90,70,"none","muted",2), Circle(90,20,9,"chart1")], "0 0 180 180", "Orbit", 180)
toggle = Button($run ? "Pause" : "Resume", @Set($run, $run == false))
$part = "Cabin"
$note = "Pick a system"
panel = InteractiveSvg($part, station, ["Cabin", "Radio"], @Set($note, "Inspecting " + $part))
station = Svg([Rect(25,30,100,60,"chart1"), G([Circle(215,60,30,"chart2"), Circle(215,60,12,"ink")])], "0 0 300 120", "Station")
$stop = "Pier"
trip = Map($stop, route, [{label:"Pier", x:40, y:80}, {label:"Park", x:250, y:50}])
route = Svg([Line(40,80,250,50,"chart1",5)], "0 0 300 130", "Harbor route")
parts = Svg([Rect(16, 20, 22, 120, "surface", "ink", 2), Rect(48, 20, 22, 120, "surface", "ink", 2), Rect(100, 28, 120, 16, "surface", "ink", 2), Rect(100, 68, 120, 16, "surface", "ink", 2), Rect(100, 108, 120, 16, "surface", "ink", 2), Circle(27, 36, 3, "chart1"), Circle(27, 80, 3, "chart1"), Circle(27, 124, 3, "chart1"), SvgText("Sides", 43, 154, 11, "muted", "middle"), SvgText("Top", 160, 22, 11, "muted", "middle"), SvgText("Shelf", 160, 62, 11, "muted", "middle"), SvgText("Bottom", 160, 102, 11, "muted", "middle")], "0 0 240 160", "The parts: two sides, a top, a shelf and a bottom")
dial = Svg([Circle(100, 100, 80, "surface", "ink", 2), Line(100, 20, 100, 32, "muted", 2), Line(180, 100, 168, 100, "muted", 2), Line(100, 180, 100, 168, "muted", 2), Line(20, 100, 32, 100, "muted", 2), G([Line(100, 100, 100, 34, "danger", 4), Circle(100, 100, 6, "ink")], "rotate(" + $angle + " 100 100)"), Ellipse(100, 150, 18, 6, "chart3", null, null, 0.6), Path("M60 60 Q100 30 140 60", null, "info", 2), Polyline("70,130 85,120 100,130 115,120 130,130", null, "chart2", 2), Polygon("92,44 100,28 108,44", "warning")], "0 0 200 200", "A dial whose needle points at the angle", 200)
$angle = 45
anchors = Svg([Line(110, 0, 110, 90, "faint", 1), SvgText("start", 110, 20, 14, "ink", "start"), SvgText("middle", 110, 45, 14, "info", "middle", "medium"), SvgText("end", 110, 70, 14, "danger", "end", "semibold")], "0 0 220 90", "Text anchored at one x")
loose = Circle(12, 12, 10, "chart4")
`;

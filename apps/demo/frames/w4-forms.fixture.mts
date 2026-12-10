// The gallery's reply: the program of tests/w4-forms.test.contract, already ended.
import type { TypeScriptSources } from '../app.contract.d.ts';

const PROGRAM = `$name = ""
$qty = 2
$note = ""
$size = "m"
$drink = ""
$level = 40
$agree = false
$plan = "basic"
$day = "2026-12-20"
$left = 90
root = Col([order, echo, tools])
order = Form([name, qty, note, size, drink, level, agree, plan, day, send])
name = Input($name, "Name", "text", "Your name", {required: true, minLength: 2})
qty = Input($qty, "Quantity", "number", "1", {min: 1})
note = TextArea($note, "Note", "Anything else?", 3)
size = SegmentedControl($size, ["s", "m", "l"])
drink = Select($drink, ["Tea", "Coffee"], "Drink", "Choose a drink", {required: true})
level = Slider($level, 0, 100, 10, "Volume", "%")
agree = Checkbox($agree, "I agree to the terms", false, {required: true})
plan = RadioGroup($plan, [{value: "basic", label: "Basic", description: "One person"}, {value: "pro", label: "Pro", description: "A team"}], "Plan", "cards")
day = DatePicker($day, "Day", "2026-12-01", "2026-12-31")
send = Button("Send order", @ToAssistant("Order sent"))
echo = Text("Hello " + $name)
tools = Row([timer, more, tile], 12, "start", "start", true)
timer = Timer($left, "Tea")
more = IconButton("plus", @Set($qty, $qty + 1), "Add one")
tile = Pressable([Text("Pick Pro")], @Set($plan, "pro"))
`;

export default {
  openuiStream: () => ({ text: PROGRAM, done: true, chunks: 1, error: '' }),
} satisfies Partial<TypeScriptSources>;

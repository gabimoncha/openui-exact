// Vendored from intelligent-ui/src/lib/library.ts and defineComponents.ts; see
// UPSTREAM for the changes. Exports the parts; src/library/default.ts makes the library.
import { Badge } from "./Badge";
import { Box } from "./Box";
import { Button } from "./Button";
import { Caption } from "./Caption";
import { Card } from "./Card";
import { Carousel } from "./Carousel";
import { Chart } from "./Chart";
import { Checkbox } from "./Checkbox";
import { Code } from "./Code";
import { Col } from "./Col";
import { DatePicker } from "./DatePicker";
import { Divider } from "./Divider";
import { Form } from "./Form";
import { Grid } from "./Grid";
import { Icon } from "./Icon";
import { IconButton } from "./IconButton";
import { Image } from "./Image";
import { Input } from "./Input";
import { Label } from "./Label";
import { Link } from "./Link";
import { List, ListItem } from "./List";
import { Markdown } from "./Markdown";
import { Popover } from "./Popover";
import { Pressable } from "./Pressable";
import { Quote } from "./Quote";
import { RadioGroup } from "./RadioGroup";
import { Row } from "./Row";
import { SegmentedControl } from "./SegmentedControl";
import { Select } from "./Select";
import { Slider } from "./Slider";
import { Spacer } from "./Spacer";
import { svgComponents } from "./Svg";
import { Table } from "./Table";
import { Text } from "./Text";
import { TextArea } from "./TextArea";
import { Timer } from "./Timer";
import { Title } from "./Title";
import { functions } from "./functions";

export { functions };

/**
 * Primitives the model arranges itself, plus a widget for what a model
 * cannot draw (a sandboxed HTML page). Layout is never fixed here.
 * Generic @functions let a page compute with its own state, so an answer can be
 * a working tool rather than a form sent back to the assistant.
 *
 * Importing this runs no createLibrary, so a host can spread it into its own
 * library or take a subset.
 */
export const intelligentComponents = [
  Col,
  Row,
  Box,
  Grid,
  Card,
  Carousel,
  Popover,
  Divider,
  Spacer,
  Title,
  Text,
  Caption,
  Label,
  Badge,
  Link,
  List,
  ListItem,
  Markdown,
  Quote,
  Code,
  Button,
  IconButton,
  Pressable,
  Input,
  TextArea,
  Select,
  SegmentedControl,
  Slider,
  Checkbox,
  RadioGroup,
  DatePicker,
  Timer,
  Form,
  Image,
  Icon,
  Table,
  Chart,
  ...svgComponents,
];

export const componentGroups = [
  {
    name: "Layout",
    components: ["Col", "Row", "Box", "Grid", "Card", "Carousel", "Popover", "Divider", "Spacer"],
    notes: [
      '- gap and padding count 4px steps. Length is px or a CSS length like "50%". Radius is "sm", "md", "lg", "xl", "full" or px.',
      '- Color is "ink", "muted", "faint", "surface", "info", "success", "warning", "danger", "purple", "pink", "chart1" to "chart6", or a CSS color. As a background, status colors are soft tints.',
    ],
  },
  {
    name: "Text",
    components: [
      "Title",
      "Text",
      "Caption",
      "Label",
      "Badge",
      "Link",
      "List",
      "ListItem",
      "Markdown",
      "Quote",
      "Code",
    ],
  },
  {
    name: "Inputs",
    components: [
      "Button",
      "IconButton",
      "Pressable",
      "Input",
      "TextArea",
      "Select",
      "SegmentedControl",
      "Slider",
      "Checkbox",
      "RadioGroup",
      "DatePicker",
      "Timer",
      "Form",
    ],
    notes: [
      "- An input's first argument is its value, usually a $variable that other statements read.",
      '- Every input either changes something shown on the page, or sits in a Form whose submit Button sends a short first-person @ToAssistant ("Help me choose a bike"); the form values go with it. No dead inputs.',
      '- In a Form, a field\'s last argument rules is checked before the form sends, and an error shows under the field. Rules is {required?, min?, max?, minLength?, maxLength?, email?, url?, numeric?, pattern?}: Input($email, "Email", "text", null, {required: true, email: true}).',
    ],
  },
  {
    name: "Media and data",
    components: ["Image", "Icon", "Table", "Chart"],
  },
  {
    name: "Drawing",
    components: [
      "Svg",
      "G",
      "Circle",
      "Ellipse",
      "Rect",
      "Line",
      "Path",
      "Polyline",
      "Polygon",
      "SvgText",
    ],
  },
];

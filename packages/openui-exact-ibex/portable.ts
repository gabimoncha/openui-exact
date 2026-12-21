// Android ignores the iOS filled/bordered configurations. Keep the existing
// button actions and draw the selected state with a contrasting surface.
function androidViews(source: string) {
  return source
    .replaceAll('padding=l.padding', 'box-sizing="border-box" padding=l.padding')
    .replaceAll(
      'height=max(120, min(400, s.height))',
      'height=(s.cssHeight == "" ? "auto" : s.cssHeight), aspect-ratio=(s.width / max(1, s.height))',
    )
    .replace(/^( +)buttonStyle=\((.+) \? "filled" : "bordered"\)$/gm, (_, indent: string, selected: string) =>
      [
        'appearance="none" box-sizing="border-box" border-radius=14 padding="10px 14px"',
        'align-items="center" justify-content="center"',
        `background-color=(${selected} ? "AccentColor" : "-exact-tertiary-fill")`,
        `color=(${selected} ? "AccentColorText" : "-exact-label")`,
      ]
        .map((line) => indent + line)
        .join('\n'),
    );
}

export function portable(source: string, host: string) {
  // Exact rejects an entire transaction if even one body label has
  // aria-level=0. Only headings carry a level.
  source = source.replace(
    /    text n.label testId=n.testId\n      role=\(n.variant == "heading"[^\n]*\n      aria-level=[^\n]*\n      font=[^\n]*/,
    `    if n.variant == "heading":
      text n.label testId=n.testId role="heading" aria-level=2 font="-exact-title3"
    else:
      text n.label testId=n.testId font="-exact-body"`,
  );
  if (host === 'linux') {
    // exact:content's Badge implicitly requests exactViewport, which Linux
    // currently can't link beside an app.ts worker.
    source = source.replace(
      'use Badge from "exact:content"',
      `component Badge:
  props:
    label: string
    tint: string?
  view:
    column padding="3px 8px" border-radius=8 background-color="-exact-secondary-background":
      text label color=(tint ?? "-exact-label") font="-exact-footnote"`,
    );
  }
  // Keep the displayed value in the input's own synchronous event turn.
  // Otherwise the old reply overwrites the new value and moves the caret
  // backwards while the next source call is in flight.
  // Android's EditText can stay focused after a button press, so it
  // needs the reply's value on reset even before a blur event.
  if (host !== 'android' && host !== 'windows')
    source = source.replace(
      /component (?:DefaultInput|DefaultTextArea|FixturesInput)View[\s\S]*?(?=\n\/\/ components\/)/g,
      (block) =>
        block
          .replace(
            '  state touched = false',
            '  state touched = false\n  state typing = false\n  state localValue = ""',
          )
          .replace('    edit(id, value)', '    typing = true\n    localValue = value\n    edit(id, value)')
          .replace('  action left\n', '  action left\n    typing = false\n')
          .replace('value=f.value', 'value=(typing ? localValue : f.value)'),
    );
  if (host === 'ios' || host === 'android' || host === 'macos') {
    // Let adjacent stacks fill their own line at phone widths. Controls
    // within a stack can still sit beside one another.
    source = source
      .replaceAll('flex=l.flex', 'flex-grow=l.flex')
      .replaceAll(
        'flex-wrap=(l.columns != "" || n.surface == "carousel" || n.wrap ? "wrap" : "nowrap")',
        'flex-wrap="wrap"',
      )
      .replaceAll(
        'width=(l.width != "" ? l.width : "auto")',
        'width=(l.width != "" ? l.width : n.direction == "column" ? "100%" : "auto")',
      )
      .replace(/(component DefaultSegmentedControlView[\s\S]*?)(?=\n\/\/ components\/)/, (block) =>
        block
          .replace('row role="radiogroup"', 'row gap=6')
          .replace('button role="radio"', 'button min-height=48')
          .replace(
            'aria-checked=(f.value == o.value)',
            'aria-pressed=(f.value == o.value)\n              buttonStyle=(f.value == o.value ? "filled" : "bordered")',
          )
          .replace('flex=(f.block ? 1 : 0)', 'flex-grow=(f.block ? 1 : 0)'),
      );
  }
  if (host === 'android') return androidViews(source);
  // Linux links copyText through a provider which excludes the JS worker.
  if (host !== 'windows' && host !== 'linux') return source;
  const lines = source.split('\n');
  const result: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const content = line.trimStart();
    const prefix = line.slice(0, line.length - content.length);
    function block(...replacement: string[]) {
      while (i + 1 < lines.length && lines[i + 1]!.startsWith(prefix + '  ')) i++;
      for (const row of replacement) result.push(prefix + row);
    }
    if (content === 'action copy' || content.startsWith('button press=copy ')) block();
    else if (content.startsWith('image ')) {
      if (content.startsWith('image t.url')) block('text n.label');
      else if (content.includes('symbol:minus')) block('text (open ? "−" : "+")');
      else if (content.includes('symbol:select-fill'))
        block(content.includes('f.checked') ? 'text (f.checked ? "✓" : "○")' : 'text (f.value == o.value ? "✓" : "○")');
      else if (content.includes('symbol:copy')) block('text "Copy"');
      else if (content.includes('alt=n.label')) block('text n.label testId=n.testId');
      else if (content.includes('r.icon')) block('text r.text');
      else block('text "•"');
    } else if (content.startsWith('link href='))
      block(content.startsWith('link href=r.') ? 'text r.text' : 'text n.label testId=n.testId');
    else if (host === 'linux') result.push(line);
    // The Windows text, date and select fallbacks have no input to supply an
    // event type. Remove their unused handlers along with the controls.
    else if (/^action (?:typed\(|picked\(|left$)/.test(content)) block();
    else if (content.startsWith('select '))
      block(
        'row gap=6 flex-wrap="wrap" testId=n.testId:',
        '  for o, i in f.options key=i:',
        '    button o.label press=edit(n.id, o.value) disabled=n.disabled aria-pressed=(f.value == o.value)',
      );
    else if (content.startsWith('input type="range"'))
      block(
        'row gap=6 testId=n.testId:',
        '  button "−" press=slid(n.id, max(f.min, (parseNumber(f.value) ?? f.min) - f.step)) disabled=n.disabled',
        '  button "+" press=slid(n.id, min(f.max, (parseNumber(f.value) ?? f.min) + f.step)) disabled=n.disabled',
      );
    else if (/^(input|textarea) /.test(content))
      block('text (f.value == "" ? f.placeholder : f.value) testId=n.testId');
    else
      result.push(
        line
          .replace(
            /^( +)(table|thead|tbody|tr|th|td|hr)(?= |$)/,
            (_, p: string, kind: string) =>
              p +
              (kind === 'tr'
                ? 'row'
                : kind === 'hr'
                  ? 'column height=1 background-color="-exact-secondary-label"'
                  : 'column'),
          )
          .replace(' scope="col"', ''),
      );
  }
  return result.join('\n');
}

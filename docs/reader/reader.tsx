import { DocsLayout } from 'fumadocs-ui/layouts/docs';
import { DocsBody, DocsPage, DocsTitle } from 'fumadocs-ui/page';
import { RootProvider } from 'fumadocs-ui/provider/astro';

export const repo = 'https://github.com/gabimoncha/openui-exact';
const base = '/openui-exact/';
export const guides = (
  [
    ['exact', 'Integration'],
    ['components', 'Components'],
    ['prompting', 'Prompting'],
  ] as const
).map(([id, name]) => ({ id, name, url: base + id + '.html', type: 'page' as const }));

export interface Guide {
  url: string;
  title: string;
  anchor: string;
  toc: { title: string; url: string; depth: number }[];
  html: string;
}

export function Reader({ url, title, anchor, toc, html }: Guide) {
  return (
    <RootProvider
      pathname={url}
      search={{
        options: { type: 'static', api: base + 'search.json' },
        links: guides.map((page) => [page.name, page.url]),
      }}
    >
      <DocsLayout
        tree={{ name: 'Documentation', children: guides }}
        nav={{
          title: (
            <>
              <img src="mark.svg" width={28} height={28} alt="" />
              openui-exact
            </>
          ),
          url: base,
        }}
        githubUrl={repo}
        links={[{ text: 'Playground', url: base }]}
      >
        <DocsPage
          toc={toc}
          breadcrumb={{ enabled: false }}
          tableOfContentPopover={{ trigger: { 'aria-label': 'On this page' } }}
        >
          <DocsTitle id={anchor}>{title}</DocsTitle>
          <DocsBody id="guide" dangerouslySetInnerHTML={{ __html: html }} />
        </DocsPage>
      </DocsLayout>
    </RootProvider>
  );
}

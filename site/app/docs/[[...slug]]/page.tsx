import Link from 'next/link';
import { DocsBody, DocsDescription, DocsPage, DocsTitle } from 'fumadocs-ui/layouts/docs/page';
import { createRelativeLink } from 'fumadocs-ui/mdx';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getMDXComponents } from '@/components/mdx';
import { source } from '@/lib/source';

export default async function Page(props: PageProps<'/docs/[[...slug]]'>) {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();
  const MDX = page.data.body;
  const [section, topic] = params.slug ?? [];
  const olderWorkflow = ['quickstart', 'guide', 'releases'].includes(section ?? '')
    || (section === 'install' && topic !== 'docs-site')
    || (section === 'develop' && ['api', 'host'].includes(topic ?? ''));

  return (
    <DocsPage toc={page.data.toc} full={page.data.full}>
      <DocsTitle className="font-display text-[2.5rem] font-normal leading-tight">{page.data.title}</DocsTitle>
      <DocsDescription>{page.data.description}</DocsDescription>
      <DocsBody>
        {olderWorkflow && (
          <aside className="not-prose mb-6 border-l-2 border-brand bg-fd-card px-4 py-3 text-sm leading-relaxed" aria-label="版本说明">
            <strong>旧平台参考。</strong> 本页保留已有操作、安装或接口资料。使用 Studio 时，请从
            <Link href="/docs/studio/start/" className="mx-1 font-semibold underline underline-offset-4">当前手册</Link>
            查找对应流程。
          </aside>
        )}
        <MDX components={getMDXComponents({ a: createRelativeLink(source, page) })} />
      </DocsBody>
    </DocsPage>
  );
}

export async function generateStaticParams() {
  return source.generateParams();
}

export async function generateMetadata(props: PageProps<'/docs/[[...slug]]'>): Promise<Metadata> {
  const params = await props.params;
  const page = source.getPage(params.slug);
  if (!page) notFound();
  return { title: page.data.title, description: page.data.description };
}

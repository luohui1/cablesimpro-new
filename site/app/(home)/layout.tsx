import { HomeLayout } from 'fumadocs-ui/layouts/home';
import { baseOptions } from '@/lib/layout.shared';

const links = [
  { text: '文档目录', url: '/docs/' },
  { text: '快速上手', url: '/docs/studio/start/' },
  { text: '方法与依据', url: '/docs/methods/' },
  { text: '旧版参考', url: '/docs/studio/scope/' },
];

export default function Layout({ children }: LayoutProps<'/'>) {
  return <HomeLayout {...baseOptions()} links={links}>{children}</HomeLayout>;
}

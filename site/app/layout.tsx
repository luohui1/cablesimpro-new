import '@fontsource-variable/noto-sans-sc';
import '@chinese-fonts/dyh/dist/SmileySans-Oblique/result.css';
import 'katex/dist/katex.min.css';
import './global.css';
import { GeistMono } from 'geist/font/mono';
import { GeistPixelSquare } from 'geist/font/pixel';
import { GeistSans } from 'geist/font/sans';
import type { Metadata } from 'next';
import { Provider } from '@/components/provider';

export const metadata: Metadata = {
  title: { template: '%s | Cable Studio 文档', default: 'Cable Studio 文档中心' },
  description: '电缆型号、载流量校核与交付手册。包含 Cable Studio 日常流程、Agent 审阅、工程依据和旧平台参考。',
};

export default function Layout({ children }: LayoutProps<'/'>) {
  return (
    <html
      lang="zh-CN"
      className={`${GeistSans.variable} ${GeistMono.variable} ${GeistPixelSquare.variable}`}
      suppressHydrationWarning
    >
      <body className="flex min-h-screen flex-col">
        <Provider>{children}</Provider>
      </body>
    </html>
  );
}

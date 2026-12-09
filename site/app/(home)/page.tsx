import { ArrowDownRight, ArrowRight, ArrowUpRight } from 'lucide-react';
import Link from 'next/link';

import { VideoShowcase } from '@/components/video-player';
import { studioDocs } from '@/lib/studio-nav';
import sheet from './studio-home.module.css';

const reference = [
  ['旧版工作台', '/docs/guide/', '旧界面的操作方式与完整示例。'],
  ['方法与依据', '/docs/methods/', '标准条款、方法适用范围和验证算例。'],
  ['插件规范', '/docs/develop/', '插件契约、清单、声明式示例与宿主参考。'],
] as const;

function SectionDrawing() {
  return (
    <figure className={sheet.drawing}>
      <div className={sheet.drawingLabel}><span>FIG. 01</span><span>三芯电缆 · 结构示意</span></div>
      <svg viewBox="0 0 400 290" role="img" aria-label="三芯电缆断面示意：铜色导体外是绝缘层和屏蔽层，三芯外是护套。">
        <defs>
          <pattern id="studio-grid" width="20" height="20" patternUnits="userSpaceOnUse">
            <path d="M20 0H0v20" fill="none" stroke="#31454a" strokeWidth="0.8" />
          </pattern>
          <g id="studio-core">
            <circle r="35" fill="#23383c" stroke="#a1b6b1" strokeWidth="1.3" />
            <circle r="29" fill="#7d918d" fillOpacity=".18" stroke="#a1b6b1" strokeWidth=".8" />
            <circle r="19" fill="#553c2d" stroke="#e59a68" strokeWidth="1.2" />
            <g fill="none" stroke="#eeb28b" strokeWidth=".75">
              <circle r="5" />
              <circle cx="10" r="5" /><circle cx="-10" r="5" />
              <circle cx="5" cy="8.7" r="5" /><circle cx="-5" cy="8.7" r="5" />
              <circle cx="5" cy="-8.7" r="5" /><circle cx="-5" cy="-8.7" r="5" />
            </g>
          </g>
        </defs>
        <path fill="url(#studio-grid)" d="M0 0h400v290H0z" />
        <path d="M28 142h344M201 27v231" fill="none" stroke="#53676a" strokeDasharray="3 5" />
        <circle cx="201" cy="143" r="108" fill="none" stroke="#526a6b" strokeDasharray="3 6" />
        <circle cx="201" cy="143" r="93" fill="#172b31" stroke="#afc1bb" strokeWidth="2.2" />
        <circle cx="201" cy="143" r="84" fill="#1d3238" stroke="#6a8280" strokeWidth="4" />
        <circle cx="201" cy="143" r="77" fill="none" stroke="#a1b6b1" strokeWidth=".8" />
        <use href="#studio-core" x="201" y="104" /><use href="#studio-core" x="165" y="168" /><use href="#studio-core" x="237" y="168" />
        <path d="M201 104 285 66h48M137 161l-48 16H51M274 201l45 33h38" fill="none" stroke="#e5a275" strokeWidth="1" />
        <g fill="#e5a275"><circle cx="201" cy="104" r="2.6" /><circle cx="137" cy="161" r="2.6" /><circle cx="274" cy="201" r="2.6" /></g>
        <g fill="#ecdfd1" fontSize="11" fontFamily="system-ui, sans-serif">
          <text x="293" y="60">导体</text><text x="48" y="170">屏蔽层</text><text x="324" y="228">护套</text>
        </g>
        <path d="M108 258h186m-186-5v10m186-10v10" stroke="#869d9b" />
      </svg>
      <figcaption><span>型号版次 → 工况 → 运行记录</span><span>不按比例</span></figcaption>
    </figure>
  );
}

export default function HomePage() {
  return (
    <main className={sheet.page}>
      <section className={sheet.hero} aria-labelledby="studio-title">
        <div>
          <p className={sheet.kicker}>CABLESIMPRO <span>/</span> 工程手册</p>
          <h1 id="studio-title">Cable Studio<span>文档中心</span></h1>
          <p className={sheet.intro}>从电缆型号到载流量校核，再到交付文件。每一步都能回到所用的版次、工况和计算依据。</p>
          <div className={sheet.actions}>
            <Link href="/docs/studio/start/" className={sheet.primary}>开始使用 <ArrowRight size={17} aria-hidden /></Link>
            <Link href="/docs/" className={sheet.textLink}>浏览全部文档 <ArrowUpRight size={15} aria-hidden /></Link>
          </div>
        </div>
        <SectionDrawing />
      </section>

      <section className={sheet.chapter} aria-labelledby="studio-paths">
        <div className={sheet.sectionLead}>
          <p className={sheet.kicker}>01 <span>/</span> 工作流程</p>
          <h2 id="studio-paths">你今天要做什么？</h2>
          <p>从实际任务进入手册。工作台和 Agent 使用同一份工程数据。</p>
        </div>
        <ul className={sheet.paths}>
          {studioDocs.map((entry) => (
            <li key={entry.id}>
              <Link href={entry.url}>
                <span className={sheet.routeCode}>{entry.code}</span>
                <span><strong>{entry.title}</strong><small>{entry.note}</small></span>
                <ArrowUpRight size={19} aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </section>

      <section className={sheet.chapter} aria-labelledby="reference-library">
        <div className={sheet.sectionLead}>
          <p className={sheet.kicker}>02 <span>/</span> 参考资料</p>
          <h2 id="reference-library">方法、规范和旧版资料</h2>
          <p>旧站页面和链接路径保留；旧版画面不代表 Studio 当前的界面或能力。</p>
        </div>
        <div className={sheet.references}>
          {reference.map(([label, href, description]) => (
            <Link key={href} href={href}>
              <strong>{label} <ArrowUpRight size={15} aria-hidden /></strong>
              <small>{description}</small>
            </Link>
          ))}
        </div>
        <details id="walkthroughs" className={sheet.archive}>
          <summary>观看旧平台实机演示 <ArrowDownRight size={17} aria-hidden /></summary>
          <p>四支旧版视频仍可作流程参考。新界面的操作步骤以 Studio 手册为准。</p>
          <VideoShowcase />
        </details>
      </section>
    </main>
  );
}

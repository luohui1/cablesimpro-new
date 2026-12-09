import { useEffect, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { BrandMark, BrandWordmark } from "./brand";
import { Button } from "./ui/button";
import { Dialog } from "./ui/dialog";
import { desktopWelcome, SEEN_GUIDE, SEEN_LAUNCH, STARTUP_ANIMATION_MS } from "@/lib/desktop-welcome";
import { preferences } from "@/lib/preferences";

const steps = [
  { title: "开始一个工程", text: "从「工程」新建研究，在型号库选择已保存的电缆版本。先确认结构与材料，再填写敷设和环境条件。" },
  { title: "运行计算，复核结果", text: "本地载流量等核心计算不需要登录。计算后在运行记录核对输入、适用范围和方法验证状态，再导出交付文件。" },
  { title: "可选：连接组织账号", text: "在「我的」登录管理员创建的账号，查看组织、角色及 AI / 超算额度。云服务不可用时，仍可继续本地工作。" },
] as const;

function stored(scope: "localStorage" | "sessionStorage", key: string, set = false) {
  try {
    const storage = window[scope];
    if (set) storage.setItem(key, "1");
    return storage.getItem(key) === "1";
  } catch {
    return false;
  }
}

function Startup({ finish }: { finish: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const element = dialog.current;
    if (!element || typeof element.showModal !== "function") { finish(); return; }
    try { if (!element.open) element.showModal(); } catch { finish(); return; }
    button.current?.focus();
    const timer = window.setTimeout(finish, STARTUP_ANIMATION_MS);
    return () => { window.clearTimeout(timer); if (element?.open) element.close(); };
  }, [finish]);
  return <dialog ref={dialog} className="desktop-launch" aria-label="CableSimPro 启动画面" onCancel={event => { event.preventDefault(); finish(); }}>
    <div className="desktop-launch-brand"><span aria-hidden="true"><BrandMark /></span><BrandWordmark /></div>
    <Button ref={button} variant="ghost" type="button" onClick={finish}>跳过开屏</Button>
  </dialog>;
}

export function useDesktopWelcome() {
  const [plan] = useState(() => desktopWelcome({
    hostname: window.location.hostname, pathname: window.location.pathname,
    reducedMotion: preferences().reducedMotion || window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    launchSeen: stored("sessionStorage", SEEN_LAUNCH), guideSeen: stored("localStorage", SEEN_GUIDE),
  }));
  const [launch, setLaunch] = useState(plan.animate);
  const [guide, setGuide] = useState(plan.guide);
  const [step, setStep] = useState(0);
  useEffect(() => { if (plan.animate) stored("sessionStorage", SEEN_LAUNCH, true); }, [plan.animate]);
  const finishLaunch = useRef(() => setLaunch(false)).current;
  return {
    launch, guide, step, setStep, finishLaunch,
    showGuide: () => { setStep(0); setGuide(true); },
    closeGuide: () => { stored("localStorage", SEEN_GUIDE, true); setGuide(false); },
  };
}

export function DesktopWelcome({ state, theme }: { state: ReturnType<typeof useDesktopWelcome>; theme: "light" | "dark" }) {
  const navigate = useNavigate();
  if (state.launch) return <Startup finish={state.finishLaunch} />;
  if (!state.guide) return null;
  const current = steps[state.step];
  const last = state.step === steps.length - 1;
  return <Dialog open title="快速入门" description={`第 ${state.step + 1} 步，共 ${steps.length} 步`}
    onOpenChange={open => { if (!open) state.closeGuide(); }}
    actions={<>
      <Button variant="ghost" type="button" onClick={state.closeGuide}>{last ? "稍后登录" : "跳过引导"}</Button>
      {!!state.step && <Button variant="secondary" type="button" onClick={() => state.setStep(state.step - 1)}>上一步</Button>}
      <Button type="button" onClick={() => {
        if (!last) { state.setStep(state.step + 1); return; }
        state.closeGuide();
        void navigate({ to: "/me", search: { theme } });
      }}>{last ? "打开我的账号" : "下一步"}</Button>
    </>}>
    <div className="desktop-guide-step" aria-live="polite"><h3>{current.title}</h3><p>{current.text}</p></div>
  </Dialog>;
}

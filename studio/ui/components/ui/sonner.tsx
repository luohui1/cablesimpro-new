"use client"

// shadcn/ui sonner (base-nova) with this app's theme store in place of next-themes. Its colours, border and radius come from
// the theme (ui/styles/theme.css, [data-sonner-toaster]), not from inline variables.
import { CircleCheckIcon, InfoIcon, Loader2Icon, OctagonXIcon, TriangleAlertIcon } from "lucide-react"
import { WorkspaceIcon } from "@/kit/icon"
import { Toaster as Sonner, type ToasterProps } from "sonner"
import { useTheme } from "@/state/theme"

const Toaster = (props: ToasterProps) => {
  const theme = useTheme(state => state.theme)
  return (
    <Sonner
      theme={theme}
      className="toaster group"
      icons={{
        success: <WorkspaceIcon name="status/success" className="size-4 text-success" fallback={<CircleCheckIcon className="size-4 text-success" />} />,
        info: <WorkspaceIcon name="status/info" className="size-4 text-ink-2" fallback={<InfoIcon className="size-4 text-ink-2" />} />,
        warning: <WorkspaceIcon name="status/warning" className="size-4 text-attention" fallback={<TriangleAlertIcon className="size-4 text-attention" />} />,
        error: <WorkspaceIcon name="status/error" className="size-4 text-error" fallback={<OctagonXIcon className="size-4 text-error" />} />,
        loading: <WorkspaceIcon name="status/spinner" className="size-4 animate-spin text-ink-2 motion-reduce:animate-none" fallback={<Loader2Icon className="size-4 animate-spin text-ink-2" />} />,
      }}
      {...props}
    />
  )
}

export { Toaster }

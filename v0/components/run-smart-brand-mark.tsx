import { BrandLogo } from "@/components/brand-logo"
import { cn } from "@/lib/utils"

type RunSmartBrandMarkProps = {
  compact?: boolean
  className?: string
  size?: "sm" | "md" | "lg"
}

/** In-app header brand: the app tile when compact, otherwise the lockup. */
export function RunSmartBrandMark({ compact = false, className, size = "md" }: RunSmartBrandMarkProps) {
  if (compact) {
    return (
      <img
        src="/favicon.svg"
        alt="CoachRunner"
        className={cn("rounded-lg", size === "lg" ? "h-10 w-10" : "h-8 w-8", className)}
      />
    )
  }
  return (
    <div className={cn("inline-flex", className)}>
      <BrandLogo className="w-36" />
    </div>
  )
}

import { cn } from "@/lib/utils"

type BrandLogoProps = {
  layout?: "horizontal" | "stacked"
  /** "auto" follows the .dark class. "dark" is for surfaces that are always dark. */
  surface?: "auto" | "light" | "dark"
  /** Set a width. Keep at least 120px (horizontal) or 80px (stacked). */
  className?: string
}

/** CoachRunner lockup. The SVGs carry their own clear space; never restyle them. */
export function BrandLogo({ layout = "horizontal", surface = "auto", className }: BrandLogoProps) {
  const src = (tone: "colour-on-light" | "reversed-on-dark") => `/brand/lockup-${layout}-${tone}.svg`
  const img = (tone: "colour-on-light" | "reversed-on-dark", extra?: string) => (
    <img src={src(tone)} alt="CoachRunner" className={cn("h-auto", className, extra)} />
  )

  if (surface === "light") return img("colour-on-light")
  if (surface === "dark") return img("reversed-on-dark")
  return (
    <>
      {img("colour-on-light", "dark:hidden")}
      {img("reversed-on-dark", "hidden dark:block")}
    </>
  )
}

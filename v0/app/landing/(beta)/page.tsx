import type { Metadata } from "next";
import { redirect } from "next/navigation";

export const metadata: Metadata = {
  title: "CoachRunner | Adaptive AI Running Coach",
  description:
    "CoachRunner adapts your training plan to how you feel so you stay consistent and improve safely.",
  alternates: {
    canonical: "/landing",
  },
  openGraph: {
    title: "CoachRunner | Adaptive AI Running Coach",
    description:
      "CoachRunner adapts your training plan to how you feel so you stay consistent and improve safely.",
    url: "/landing",
    type: "website",
    images: [
      {
        url: "/og-image-1200x630.png",
        width: 1200,
        height: 630,
        alt: "CoachRunner app preview",
      },
    ],
  },
  twitter: {
    title: "CoachRunner | Adaptive AI Running Coach",
    description:
      "CoachRunner adapts your training plan to how you feel so you stay consistent and improve safely.",
    images: ["/og-image-1200x630.png"],
    card: "summary_large_image",
  },
};

export default function LandingPage() {
  redirect("/");
}

import type { Metadata } from "next";
import { Methodology } from "@/components/methodology/Methodology";

export const metadata: Metadata = { title: "How risk is scored · Weather-Aware Truck Routing" };

export default function MethodologyPage() {
  return <Methodology />;
}

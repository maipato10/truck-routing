import { Suspense } from "react";
import { PlannerPage } from "@/components/planner/PlannerPage";

/** Thin route: the planner reads the URL, so it renders inside a Suspense boundary. */
export default function Home() {
  return (
    <Suspense fallback={null}>
      <PlannerPage />
    </Suspense>
  );
}

/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { FloatingNav } from "@/components/layout/FloatingNav";
import {
  Hero,
  Services,
  Why,
  TechStack,
  Work,
  Process,
  Principles,
  Contact,
  FinalCTA,
  LoadingSequence,
} from "@/features/home/components";

export default function App() {
  return (
    <>
      <LoadingSequence />
      <FloatingNav />
      <main id="top" className="relative min-h-screen bg-background text-foreground transition-colors">
        <Hero />
        <Services />
        <Why />
        <TechStack />
        <Work />
        <Process />
        <Principles />
        <Contact />
        <FinalCTA />
      </main>
    </>
  );
}

import { Importer } from "@/components/importer";
import { SiteHeader } from "@/components/site-header";

export default function Home() {
  return (
    <div className="mx-auto min-h-screen max-w-3xl px-4 py-8 sm:px-6 sm:py-14">
      <SiteHeader />
      <main>
        <Importer />
      </main>
    </div>
  );
}

import { Importer } from "@/components/importer";
import { Landing } from "@/components/landing";
import { SiteHeader } from "@/components/site-header";

export default function Home() {
  return (
    <div className="mx-auto min-h-screen max-w-5xl px-4 py-8 sm:px-6 sm:py-14">
      <div className="max-w-3xl">
        <SiteHeader />
      </div>
      <main>
        <div className="max-w-3xl">
          <Importer />
        </div>
        <Landing />
      </main>
    </div>
  );
}

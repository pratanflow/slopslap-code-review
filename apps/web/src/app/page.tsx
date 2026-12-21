import { Button } from "@/components/ui/button";

export default function HomePage() {
  return (
    <main className="mx-auto max-w-2xl px-4 py-16">
      <h1 className="text-2xl font-semibold">Slopslap</h1>
      <p className="mt-2 text-neutral-600">
        The dashboard is not available yet.
      </p>
      <Button disabled>Connect a repository</Button>
    </main>
  );
}

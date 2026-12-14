import { SignIn } from "@clerk/nextjs";
import { Suspense } from "react";

export default function SignInPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      {/* Clerk reads the URL (usePathname), so it streams in behind a boundary. */}
      <Suspense>
        <SignIn />
      </Suspense>
    </main>
  );
}

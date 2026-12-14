import { SignUp } from "@clerk/nextjs";
import { Suspense } from "react";

export default function SignUpPage() {
  return (
    <main className="flex flex-1 items-center justify-center p-8">
      {/* Clerk reads the URL (usePathname), so it streams in behind a boundary. */}
      <Suspense>
        <SignUp />
      </Suspense>
    </main>
  );
}

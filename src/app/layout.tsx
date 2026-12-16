import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { SiteHeader } from "@/components/SiteHeader";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "Fixture",
  description: "Intramural league scheduling",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // Not `dynamic`: the provider does not read the request, so the layout stays in the
    // static shell. Auth-dependent UI sits in its own Suspense boundary (SiteHeader).
    <ClerkProvider
      signInUrl="/sign-in"
      signUpUrl="/sign-up"
      // The dashboard creates our User row on the first visit, which a coordinator needs
      // before they can add someone to a team by email.
      signInFallbackRedirectUrl="/dashboard"
      signUpFallbackRedirectUrl="/dashboard"
    >
      <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}>
        <body className="min-h-full flex flex-col">
          <SiteHeader />
          {children}
        </body>
      </html>
    </ClerkProvider>
  );
}

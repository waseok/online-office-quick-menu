import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "온라인교무실 나의 퀵메뉴",
  description: "현재 브라우저에만 저장되는 개인 맞춤형 온라인교무실 퀵메뉴",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="ko"><body>{children}</body></html>;
}

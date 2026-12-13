import type { Viewport } from "next";
import { SearchPage } from "@/components/search-page";

export const viewport: Viewport = {
  viewportFit: "cover",
  interactiveWidget: "resizes-content",
};

export default function Home() {
  return <SearchPage />;
}

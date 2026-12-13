"use client";

import dynamic from "next/dynamic";

// WebGL, ImageBitmap and localStorage are browser-only: render the studio on the client.
const Studio = dynamic(() => import("./Studio"), { ssr: false, loading: () => <div className="boot">Darkroom</div> });

export default function StudioLoader() {
  return <Studio />;
}

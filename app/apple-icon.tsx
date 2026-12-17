import { ImageResponse } from "next/og";
import { Mark } from "@/lib/mark";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

// iOS applies its own corner mask, so the background stays a full square here.
export default function AppleIcon() {
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "#0C0A09",
        }}
      >
        <Mark size={124} />
      </div>
    ),
    { ...size }
  );
}

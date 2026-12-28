"use client";

import { useEffect, useSyncExternalStore } from "react";
import { useTheme } from "next-themes";
import { Toaster as Sonner, toast, type ToasterProps } from "sonner";
import {
  CircleCheckIcon,
  InfoIcon,
  TriangleAlertIcon,
  OctagonXIcon,
  Loader2Icon,
} from "lucide-react";

// The lazy toaster lives outside the locale Suspense boundary. Follow the
// same language as the document without remounting or dropping live toasts.
function subscribeLanguage(notify: () => void) {
  const observer = new MutationObserver(notify);
  observer.observe(document.documentElement, { attributeFilter: ["lang"] });
  return () => observer.disconnect();
}

function notificationLabel() {
  return document.documentElement.lang.startsWith("zh") ? "通知" : "Notifications";
}

const Toaster = ({ ...props }: ToasterProps) => {
  const label = useSyncExternalStore(subscribeLanguage, notificationLabel, () => "Notifications");
  const { theme = "system" } = useTheme();

  // This component loads after the page, and Sonner drops what was sent before it
  // subscribed: a delete then had no Undo and was not carried out when it should
  // be. Child effects run first, so Sonner listens by now; the id stays the same.
  useEffect(() => {
    for (const missed of toast.getToasts()) {
      if ("title" in missed && typeof missed.title !== "function") {
        toast.message(missed.title, missed);
      }
    }
  }, []);

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      containerAriaLabel={label}
      className="toaster group"
      icons={{
        success: <CircleCheckIcon className="size-4" />,
        info: <InfoIcon className="size-4" />,
        warning: <TriangleAlertIcon className="size-4" />,
        error: <OctagonXIcon className="size-4" />,
        loading: <Loader2Icon className="size-4 animate-spin" />,
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      position="top-right"
      mobileOffset={{ top: "calc(4.5rem + env(safe-area-inset-top))" }}
      toastOptions={{
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  );
};

export { Toaster };

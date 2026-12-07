"use client";

import { useSyncExternalStore } from "react";
import { useFormStatus } from "react-dom";
import { Button, type ButtonProps } from "@/components/ui/button";

const never = () => () => {};

/**
 * Submit button for a server-action form: disables itself while the action
 * runs, so a slow request cannot be submitted twice.
 *
 * `waitForPage` also keeps it disabled until the page's scripts are running,
 * for a form whose request has to be sent by them. A form submitted before
 * that is posted by the browser itself, without the proof the sign-up bot
 * check asks for.
 */
export default function SubmitButton({
  children,
  pendingLabel,
  disabled,
  waitForPage,
  ...props
}: ButtonProps & { pendingLabel?: string; waitForPage?: boolean }) {
  const { pending } = useFormStatus();
  // False on the server and in the first render in the browser, true after.
  const pageRunning = useSyncExternalStore(never, () => true, () => false);
  const waiting = Boolean(waitForPage) && !pageRunning;
  return (
    <Button type="submit" disabled={pending || disabled || waiting} aria-busy={pending} {...props}>
      {pending && pendingLabel ? pendingLabel : children}
    </Button>
  );
}

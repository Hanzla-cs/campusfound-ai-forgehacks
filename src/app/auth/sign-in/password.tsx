"use client";
import { useState } from "react";
import { Icon } from "@/features/ui/parts";

/** A password box that can show what was typed, to catch a typo before sending it. */
export function PasswordField() {
  const [shown, setShown] = useState(false);
  return (
    <div className="field">
      <label htmlFor="password">Password</label>
      <div className="secret">
        <input id="password" name="password" required type={shown ? "text" : "password"} autoComplete="current-password" autoCapitalize="none" spellCheck={false} className="input" />
        <button type="button" aria-controls="password" aria-pressed={shown} onClick={() => setShown(!shown)}><Icon name="eye" size={20} />{shown ? "Hide" : "Show"}</button>
      </div>
    </div>
  );
}

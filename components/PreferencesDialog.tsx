"use client";

import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { SaveModePreferenceRow } from "@/components/harness/SaveModeMenu";
import {
  OnboardingReviewCard,
  type OnboardingDraft,
} from "./OnboardingReviewCard";

export function PreferencesDialog({
  open,
  onOpenChange,
  plan,
  onEdit,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  plan: OnboardingDraft;
  onEdit: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="tw max-h-[90dvh] overflow-y-auto">
        <DialogTitle className="text-xl font-semibold">
          Trading preferences
        </DialogTitle>
        <DialogDescription>
          Your profile and reminder apply across journals. Personal limits
          belong to this journal.
        </DialogDescription>
        <OnboardingReviewCard draft={plan} saved />
        <Button
          type="button"
          onClick={() => {
            onOpenChange(false);
            onEdit();
          }}
        >
          Edit preferences
        </Button>
        <Separator className="my-1" />
        <SaveModePreferenceRow />
      </DialogContent>
    </Dialog>
  );
}

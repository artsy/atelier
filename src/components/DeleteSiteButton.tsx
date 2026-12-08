import { Button } from "@artsy/palette";
import { useState } from "react";

interface DeleteSiteButtonProps {
  slug: string;
  disabled: boolean;
  onDeleted: () => void;
}

const NOT_UPLOADER_HINT = "Only the uploader can delete this site";

async function errorMessage(response: Response, slug: string): Promise<string> {
  try {
    const body = (await response.json()) as { error?: string };
    return body.error ?? `Could not delete ${slug}. Please try again.`;
  } catch {
    return `Could not delete ${slug}. Please try again.`;
  }
}

export function DeleteSiteButton({ slug, disabled, onDeleted }: DeleteSiteButtonProps) {
  const [deleting, setDeleting] = useState(false);

  async function handleClick() {
    const typed = window.prompt(
      `This cannot be undone. Type "${slug}" to permanently delete it, or cancel to keep it.`,
    );
    if (typed !== slug) {
      return;
    }

    setDeleting(true);
    try {
      const response = await fetch(`/api/sites/${slug}`, { method: "DELETE" });
      if (response.ok) {
        onDeleted();
        return;
      }
      window.alert(await errorMessage(response, slug));
    } catch {
      window.alert(`Could not delete ${slug}. Please try again.`);
    }
    setDeleting(false);
  }

  return (
    <Button
      size="small"
      variant="secondaryBlack"
      disabled={disabled || deleting}
      onClick={handleClick}
      aria-label={`Delete ${slug}`}
      {...(disabled && { title: NOT_UPLOADER_HINT })}
    >
      Delete
    </Button>
  );
}

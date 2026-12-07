import { fireEvent, screen, waitFor } from "@testing-library/react";
import { renderWithBoot } from "../test/renderWithBoot";
import { DeleteSiteButton } from "./DeleteSiteButton";

const fetchMock = jest.fn();
const onDeleted = jest.fn();

beforeEach(() => {
  global.fetch = fetchMock;
  jest.spyOn(window, "prompt").mockReturnValue("gallery");
  jest.spyOn(window, "alert").mockImplementation(() => undefined);
});

afterEach(() => {
  jest.restoreAllMocks();
});

function renderButton(disabled = false) {
  renderWithBoot(<DeleteSiteButton slug="gallery" disabled={disabled} onDeleted={onDeleted} />);
  return screen.getByRole("button", { name: "Delete gallery" });
}

describe("DeleteSiteButton", () => {
  it("is a small button labelled for the site", () => {
    const button = renderButton();

    expect(button).toHaveTextContent("Delete");
    expect(button).toBeEnabled();
  });

  it("is disabled, and says why, when the user isn't the uploader", () => {
    const button = renderButton(true);

    expect(button).toBeDisabled();
    expect(button).toHaveAttribute("title", "Only the uploader can delete this site");
  });

  it("asks the user to type the slug before doing anything", () => {
    fetchMock.mockResolvedValue({ ok: true });
    const button = renderButton();

    fireEvent.click(button);

    expect(window.prompt).toHaveBeenCalledWith(
      expect.stringContaining('Type "gallery" to permanently delete it'),
    );
  });

  it("does nothing when the prompt is cancelled", () => {
    jest.spyOn(window, "prompt").mockReturnValue(null);
    const button = renderButton();

    fireEvent.click(button);

    expect(fetchMock).not.toHaveBeenCalled();
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("does nothing when what was typed doesn't match the slug exactly", () => {
    jest.spyOn(window, "prompt").mockReturnValue("Gallery");
    const button = renderButton();

    fireEvent.click(button);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("sends a DELETE for the site once confirmed, then reports it deleted", async () => {
    fetchMock.mockResolvedValue({ ok: true });
    const button = renderButton();

    fireEvent.click(button);

    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
    expect(fetchMock).toHaveBeenCalledWith("/api/sites/gallery", { method: "DELETE" });
  });

  it("shows the server's message and keeps the site listed when the delete is refused", async () => {
    fetchMock.mockResolvedValue({
      ok: false,
      json: async () => ({ error: "Only the uploader can delete this site" }),
    });
    const button = renderButton();

    fireEvent.click(button);

    await waitFor(() =>
      expect(window.alert).toHaveBeenCalledWith("Only the uploader can delete this site"),
    );
    expect(onDeleted).not.toHaveBeenCalled();
    expect(button).toBeEnabled();
  });

  it("shows a generic message when the request itself fails", async () => {
    fetchMock.mockRejectedValue(new Error("offline"));
    const button = renderButton();

    fireEvent.click(button);

    await waitFor(() =>
      expect(window.alert).toHaveBeenCalledWith("Could not delete gallery. Please try again."),
    );
    expect(onDeleted).not.toHaveBeenCalled();
  });

  it("is disabled while the delete is in flight", async () => {
    let finish: (value: { ok: boolean }) => void = () => undefined;
    fetchMock.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const button = renderButton();

    fireEvent.click(button);

    await waitFor(() => expect(button).toBeDisabled());
    finish({ ok: true });
    await waitFor(() => expect(onDeleted).toHaveBeenCalled());
  });
});

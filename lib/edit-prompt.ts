/** Instructions for turning a user's request into a professional prompt, in the browser and on the server. */

export type Task = "edit-image" | "edit-video" | "animate";

const RULES: Record<Task, string> = {
  "edit-image":
    "The prompt drives an image EDITING model that receives the attached image. State the exact change, where it goes, and how it matches the light, perspective, scale and texture of the image. End by saying that everything not mentioned (faces, identity, pose, background, framing, text, colors) stays identical.",
  "edit-video":
    "The prompt drives a video EDITING model that receives the user's clip; the attached image is its first frame. State the exact change and that it holds steady in every frame. End by saying that everything not mentioned (people, faces, motion, timing, camera movement, background, audio) stays identical.",
  animate:
    "The prompt drives an image-to-video model that starts from the attached image. Describe the subject's motion, the camera movement and the mood the user asked for, in the order they happen. Keep the identity and look of the image.",
};

/** Put before a plain translation when no model could write the prompt. */
export const KEEP: Record<Task, string> = {
  "edit-image": "Edit the attached image. Make exactly this change and keep everything else identical: ",
  "edit-video": "Edit the attached video. Make exactly this change in every frame and keep everything else, including motion and timing, identical: ",
  animate: "Animate the attached image, keeping its subject and look. Do exactly this: ",
};

export function promptRequest(instruction: string, task: Task): string {
  return [
    "You write prompts for professional visual AI tools. Rewrite the user's instruction as one precise English prompt.",
    RULES[task],
    "Do exactly what the user asked: never add, remove or soften a request, and never invent objects the user did not mention. Put any text that must appear in the result in quotes, in its original language.",
    "Reply with the prompt only, at most 120 words, without notes.",
    `User instruction: ${instruction.slice(0, 1800)}`,
  ].join("\n\n");
}

/** Quoted Hebrew (a sign, a caption) is fine; an answer without English is not. */
export function usablePrompt(text: string): boolean {
  return text.length > 15 && text.length < 3000 && /[a-z]{3}/i.test(text);
}

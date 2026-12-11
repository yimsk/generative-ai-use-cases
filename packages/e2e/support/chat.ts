import { expect } from 'e2e';
import type { TestFixtures } from 'e2e';
import type { WebFixtures } from '@e2e-dev/web';

export async function sendAndExpectReply(
  { screen, browser }: Pick<TestFixtures & WebFixtures, 'screen' | 'browser'>,
  question: string
) {
  const input = screen.getByPlaceholder('Enter text');
  await input.fill(question);
  await input.press('Enter');

  // The question is shown as a user message.
  await expect(screen.getByText(question)).toBeVisible();

  // "Start over" appears when the chat has messages and is disabled while the
  // model is generating, so it is enabled once the reply is complete. When
  // sending fails, the app clears the chat and the button disappears.
  // The tests do not check what the model answered.
  await expect(screen.getByRole('button', 'Start over')).toBeEnabled({
    timeout: 90_000,
  });
  await expect(screen.getByText(question)).toBeVisible();
  await expect(
    screen.getByRole('image', 'Icon-Service/64/Amazon-Bedrock_64_White')
  ).toBeVisible();

  // Errors are shown as toasts.
  expect(
    await browser.evaluate(
      () =>
        document.querySelectorAll('[data-sonner-toast][data-type="error"]')
          .length
    )
  ).toBe(0);
}

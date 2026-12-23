/** Where signing out leads; /login shows a message when a delete did not finish. */
export function signedOutPath(deleteUnconfirmed: boolean): string {
  return deleteUnconfirmed ? "/login?error=DeleteUnconfirmed" : "/login";
}

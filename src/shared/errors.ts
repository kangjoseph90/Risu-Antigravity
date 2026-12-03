/** Safe metadata only: never keep upstream credential or request bodies in errors. */
export class AccountAuthError extends Error {
    constructor(public needsLogin: boolean, public status = 401) {
        super(`${needsLogin ? 'Sign in to this Google account again.' : 'Google authentication is temporarily unavailable.'} (HTTP ${status})`);
    }
}

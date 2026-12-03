import type { MonitorState } from './monitor';
import { mergeModelCatalogs } from '../model/catalog';

export function routingSelection(state: MonitorState) {
    const automatic = state.routing.mode !== 'manual';
    const accounts = state.accounts.filter(account => automatic
        ? !state.routing.excludedAccountIds.includes(account.id) : account.id === state.activeAccountId);
    const statuses = accounts.map(account => state.statuses[account.id]);
    return {
        automatic,
        hasAccount: automatic ? state.accounts.length > 0 : accounts.length > 0,
        catalog: mergeModelCatalogs(statuses.map(status => status?.catalog)),
        loading: statuses.some(status => !status || status.loading),
        error: automatic && !accounts.length ? 'Check an account in the account menu to enable automatic routing.'
            : statuses.some(status => status?.catalogError) ? 'Some model lists could not be refreshed. Refresh from the account menu to try again.' : undefined,
    };
}

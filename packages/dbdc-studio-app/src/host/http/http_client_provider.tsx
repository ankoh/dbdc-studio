import * as React from 'react';

import { WebHttpClient } from '@akohn/dashql/platform/web_http_client';
import { HttpClient } from '@akohn/dashql/platform/http_client';
import { HttpRequestLog, RecordingHttpClient } from './http_request_log.js';

type Props = {
    children: React.ReactElement;
};

const CLIENT_CTX = React.createContext<HttpClient | null>(null);
const REQUEST_LOG_CTX = React.createContext<HttpRequestLog | null>(null);
export const useHttpClient = () => React.useContext(CLIENT_CTX)!;
/// The http client, null outside of the provider, e.g. on a tool page that sends no requests
export const useOptionalHttpClient = () => React.useContext(CLIENT_CTX);
/// The log of the requests of the http client, null outside of the provider
export const useHttpRequestLog = () => React.useContext(REQUEST_LOG_CTX);

export const HttpClientProvider: React.FC<Props> = (props: Props) => {
    // The native host has no proxy of its own yet, the app sends its requests with fetch() there as well
    const [requestLog] = React.useState(() => new HttpRequestLog());
    const client = React.useMemo<HttpClient>(() => new RecordingHttpClient(new WebHttpClient(), requestLog), [requestLog]);
    return (
        <REQUEST_LOG_CTX.Provider value={requestLog}>
            <CLIENT_CTX.Provider value={client}>{props.children}</CLIENT_CTX.Provider>
        </REQUEST_LOG_CTX.Provider>
    );
};

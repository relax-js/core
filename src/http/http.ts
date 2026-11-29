/**
 * @module http
 * Type-safe HTTP module built on fetch() with automatic JWT handling.
 *
 * @example
 * import { configure, get, post } from './http';
 *
 * configure({ baseUrl: '/api' });
 * const response = await get('/users');
 * const users = response.as<User[]>();
 */

/**
 * Configuration options for the http module.
 */
export interface HttpOptions {
    /**
     * Root URL to remote endpoint. Used so that each method only has to specify path in requests.
     */
    baseUrl?: string;

    /**
     * Default content type to use if none is specified in the request method.
     */
    contentType?: string;

    /**
     * Checks for a JWT token in localStorage to automatically include it in requests.
     *
     * Undefined = use "jwt", null = disable.
     */
    bearerTokenName?: string | null;

    /**
     * Supplies the token for the `Authorization: Bearer` header, called before every request.
     *
     * Use it when the token lives somewhere other than a localStorage key, such as an OIDC
     * library that renews tokens in the background. When set, `bearerTokenName` is ignored.
     * Return `null` to send the request without a token. Pass `null` to remove the provider.
     *
     * @example
     * const userManager = new UserManager({ ... }); // oidc-client-ts
     * configure({
     *     getAccessToken: async () => (await userManager.getUser())?.access_token ?? null,
     * });
     */
    getAccessToken?: (() => string | null | Promise<string | null>) | null;

    /**
     * Called when a response has status 401, before the response is returned to the caller.
     *
     * Use it as the single place that reacts to an expired or missing session, typically by
     * sending the user to the login page. The caller still receives the 401 response.
     * Pass `null` to remove the handler.
     *
     * @example
     * configure({
     *     onUnauthorized: () => userManager.signinRedirect(),
     * });
     */
    onUnauthorized?: ((response: HttpResponse) => void) | null;

    /**
     * Default request timeout in milliseconds.
     * Uses `AbortSignal.timeout()` to automatically abort requests that take too long.
     * Can be overridden per-request by passing a `signal` in `RequestInit`.
     *
     * @example
     * configure({ baseUrl: '/api', timeout: 10000 }); // 10 second timeout
     */
    timeout?: number;
}

/**
 * Response for request methods.
 */
export interface HttpResponse {
    /**
     * Http status code.
     */
    statusCode: number;

    /**
     * Reason to why the status code was used.
     */
    statusReason: string;

    /**
     * True if this is a 2xx response.
     */
    success: boolean;

    /**
     * Content type of response body.
     */
    contentType: string | null;

    /**
     * Body returned.
     *
     * Parsed from JSON when the response content type contains `json` or is missing.
     * A string for other content types such as `text/html` or `text/plain`, and for failed
     * responses. `null` for 204 No Content.
     *
     * @example
     * const response = await get('/partials/user-card');
     * container.innerHTML = response.as<string>();
     */
    body: unknown;

    /**
     * Charset used in body.
     */
    charset: string | null;

    /**
     * Cast body to a type.
     */
    as<T>(): T;
}

/**
 * Error for a request the server answered with a non 2xx status. Thrown by `response.as()` on a
 * failed response.
 *
 * @example
 * try {
 *     const user = (await post('/users', JSON.stringify(user))).as<User>();
 * } catch (error) {
 *     if (error instanceof HttpError && error.response.statusCode === 409) {
 *         const conflict = error.body as ConflictDetails;
 *     }
 * }
 */
export class HttpError extends Error {
    message: string;
    response: HttpResponse;

    /**
     * What the server sent. Parsed JSON for a 4xx response whose content type contains `json`,
     * such as `application/problem+json`. The raw response text otherwise, including when that
     * JSON cannot be parsed.
     */
    body: unknown;

    constructor(response: HttpResponse, message = response.statusReason) {
        super(message);
        this.message = message;
        this.response = response;
        this.body = isJsonClientError(response)
            ? parseOrText(response.body as string)
            : response.body;
    }
}

/**
 * A server that labels a broken body as JSON should still surface as an `HttpError`, not as a
 * `SyntaxError` that hides the status, so the raw text is kept when parsing fails.
 */
function parseOrText(text: string): unknown {
    try {
        return JSON.parse(text);
    } catch {
        return text;
    }
}

function isJsonClientError(response: HttpResponse): boolean {
    return (
        response.statusCode >= 400 &&
        response.statusCode < 500 &&
        typeof response.body === 'string' &&
        response.contentType?.toLowerCase().includes('json') === true
    );
}

/**
 * HTTP request options.
 */
export interface RequestOptions {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
    mode?: 'cors' | 'no-cors' | '*cors' | 'same-origin';
    cache:
        | 'default'
        | 'no-store'
        | 'reload'
        | 'no-cache'
        | 'force-cache'
        | 'only-if-cached';
    credentials: 'omit' | 'same-origin' | 'include';
    headers: Map<string, string>;
    redirect: 'follow' | 'manual' | '*follow' | 'error';
    referrerPolicy:
        | 'no-referrer'
        | '*no-referrer-when-downgrade'
        | 'origin'
        | 'origin-when-cross-origin'
        | 'same-origin'
        | 'strict-origin'
        | 'strict-origin-when-cross-origin'
        | 'unsafe-url';

    /**
     * Will be serialized if the content type is json (and the body is an object).
     */
    body: unknown;
}

/** @internal */
declare type FetchFn = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

let config: HttpOptions = {
    bearerTokenName: 'jwt'
};

let fetchImpl: FetchFn = fetch;

/**
 * Replace the fetch implementation for testing purposes.
 *
 * @param fn - Custom fetch function, or undefined to restore the default.
 *
 * @example
 * setFetch(async (url, options) => {
 *     return new Response(JSON.stringify({ id: 1 }), { status: 200 });
 * });
 */
export function setFetch(fn?: FetchFn): void {
    fetchImpl = fn ?? fetch;
}

/**
 * Configure the http module.
 *
 * @example
 * configure({ baseUrl: '/api/v1', bearerTokenName: 'auth_token' });
 */
export function configure(options: HttpOptions): void {
    config = {
        ...config,
        ...options
    };
    if (options.bearerTokenName === undefined) {
        config.bearerTokenName = 'jwt';
    }
}

/**
 * The fetch implementation currently in use, so that `setFetch()` also controls other modules
 * in this package that talk to the network.
 *
 * @internal
 */
export function currentFetch(): FetchFn {
    return fetchImpl;
}

/**
 * Prefixes a url with the configured base url.
 *
 * @internal
 */
export function resolveUrl(url: string): string {
    if (!config.baseUrl) {
        return url;
    }

    if (url[0] !== '/' && config.baseUrl[config.baseUrl.length - 1] !== '/') {
        return `${config.baseUrl}/${url}`;
    }

    return config.baseUrl + url;
}

/**
 * The token from `getAccessToken` when configured, otherwise from localStorage. Null when token
 * handling is disabled or no token is available.
 *
 * @internal
 */
export async function bearerToken(): Promise<string | null> {
    if (config.getAccessToken) {
        return config.getAccessToken();
    }

    if (!config.bearerTokenName) {
        return null;
    }

    return localStorage.getItem(config.bearerTokenName);
}

/**
 * Invokes the configured `onUnauthorized` handler when the response is a 401.
 *
 * @internal
 */
export function reportUnauthorized(response: HttpResponse): void {
    if (response.statusCode === 401) {
        config.onUnauthorized?.(response);
    }
}

/**
 * A missing content type counts as JSON, since most APIs this module talks to return JSON
 * and some omit the header.
 */
function isJson(contentType: string | null): boolean {
    if (!contentType) {
        return true;
    }

    return contentType.toLowerCase().includes('json');
}

/**
 * Make an HTTP request.
 *
 * Successful bodies are parsed as JSON when the response content type contains `json`
 * (`application/json`, `application/problem+json`) or is missing. Any other content type,
 * such as `text/html` or `text/plain`, leaves the body as a string.
 *
 * @param url - URL to make the request against.
 * @param options - Request options.
 * @returns Response from server.
 *
 * @example
 * const response = await request('/users', { method: 'GET' });
 */
export async function request(url: string, options?: RequestInit): Promise<HttpResponse> {
    const token = await bearerToken();
    if (token) {
        options ??= {};
        const headers = new Headers(options.headers);

        if (!headers.get('Authorization')) {
            headers.set('Authorization', 'Bearer ' + token);
        }

        options.headers = headers;
    }

    if (config.timeout && !options?.signal) {
        options ??= {};
        options.signal = AbortSignal.timeout(config.timeout);
    }

    const response = await fetchImpl(resolveUrl(url), options);

    if (!response.ok) {
        const failure: HttpResponse = {
            statusCode: response.status,
            statusReason: response.statusText,
            success: false,
            contentType: response.headers.get('content-type'),
            body: await response.text(),
            charset: response.headers.get('charset'),

            as() {
                throw new HttpError(
                    failure,
                    `${options?.method ?? 'GET'} ${resolveUrl(url)} failed with status ${response.status}, ` +
                        'so there is no data to read. Check response.success before calling as(), ' +
                        'and read response.body for what the server said.'
                );
            }
        };
        reportUnauthorized(failure);
        return failure;
    }

    const contentType = response.headers.get('content-type');
    let body: unknown | null = null;
    if (response.status !== 204) {
        body = isJson(contentType) ? await response.json() : await response.text();
    }

    return {
        success: true,
        statusCode: response.status,
        statusReason: response.statusText,
        contentType: contentType,
        body: body,
        charset: response.headers.get('charset'),
        as<T>() {
            return <T>body;
        }
    };
}

/**
 * GET a resource.
 *
 * @param url - URL to get resource from.
 * @param queryString - Optional query string parameters.
 * @param options - Request options.
 * @returns HTTP response.
 *
 * @example
 * const response = await get('/users', { page: '1', limit: '10' });
 * const users = response.as<User[]>();
 */
export async function get(
    url: string,
    queryString?: Record<string, string>,
    options?: RequestInit
): Promise<HttpResponse> {
    if (!options) {
        options = {
            method: 'GET',
            headers: {
                'content-type': config.contentType ?? 'application/json'
            }
        };
    } else {
        options.method = 'GET';
    }

    if (queryString) {
        let prefix = '&';
        if (url.indexOf('?') === -1) {
            prefix = '?';
        }

        for (const key in queryString) {
            const value = queryString[key];
            url += `${prefix}${key}=${value}`;
            prefix = '&';
        }
    }

    return request(url, options);
}

/**
 * POST a resource.
 *
 * @param url - URL to post to.
 * @param data - Data to post.
 * @param options - Request options.
 * @returns HTTP response.
 *
 * @example
 * const response = await post('/users', JSON.stringify({ name: 'John' }));
 */
export async function post(
    url: string,
    data: BodyInit,
    options?: RequestInit
): Promise<HttpResponse> {
    if (!options) {
        options = {
            method: 'POST',
            body: data,
            headers: {
                'content-type': config.contentType ?? 'application/json'
            }
        };
    } else {
        options.method = 'POST';
        options.body = data;
    }

    return request(url, options);
}

/**
 * PUT a resource.
 *
 * @param url - URL to resource.
 * @param data - Data to put.
 * @param options - Request options.
 * @returns HTTP response.
 *
 * @example
 * const response = await put('/users/1', JSON.stringify({ name: 'Jane' }));
 */
export async function put(
    url: string,
    data: BodyInit,
    options?: RequestInit
): Promise<HttpResponse> {
    if (!options) {
        options = {
            method: 'PUT',
            body: data,
            headers: {
                'content-type': config.contentType ?? 'application/json'
            }
        };
    } else {
        options.method = 'PUT';
        options.body = data;
    }

    return request(url, options);
}

/**
 * DELETE a resource.
 *
 * @param url - URL to resource.
 * @param options - Request options.
 * @returns HTTP response.
 *
 * @example
 * const response = await del('/users/1');
 */
export async function del(url: string, options?: RequestInit): Promise<HttpResponse> {
    if (!options) {
        options = {
            method: 'DELETE',
            headers: {
                'content-type': config.contentType ?? 'application/json'
            }
        };
    } else {
        options.method = 'DELETE';
    }

    return request(url, options);
}

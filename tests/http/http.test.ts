import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
    configure,
    setFetch,
    request,
    get,
    post,
    put,
    del,
    HttpError,
    HttpResponse,
} from '../../src/http/http';

function createMockResponse(
    body: unknown,
    status = 200,
    statusText = 'OK',
    contentType = 'application/json'
): Response {
    const headers = new Headers();
    headers.set('content-type', contentType);
    const text = typeof body === 'string' ? body : JSON.stringify(body);

    return {
        ok: status >= 200 && status < 300,
        status,
        statusText,
        headers,
        json: async () => JSON.parse(text),
        text: async () => text,
    } as Response;
}

function catchError(fn: () => unknown): unknown {
    try {
        fn();
    } catch (error) {
        return error;
    }
    throw new Error('Expected the call to throw.');
}

describe('http module', () => {
    let mockFetch: ReturnType<typeof vi.fn>;
    let mockLocalStorage: { [key: string]: string };

    beforeEach(() => {
        mockFetch = vi.fn();
        setFetch(mockFetch);

        mockLocalStorage = {};
        vi.stubGlobal('localStorage', {
            getItem: (key: string) => mockLocalStorage[key] ?? null,
            setItem: (key: string, value: string) => {
                mockLocalStorage[key] = value;
            },
            removeItem: (key: string) => {
                delete mockLocalStorage[key];
            },
        });

        configure({
            baseUrl: undefined,
            contentType: undefined,
            bearerTokenName: 'jwt',
            getAccessToken: null,
            onUnauthorized: null,
        });
    });

    afterEach(() => {
        setFetch();
        vi.unstubAllGlobals();
    });

    describe('configure', () => {
        it('should set baseUrl for requests', async () => {
            configure({ baseUrl: '/api' });
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await get('/users');

            expect(mockFetch).toHaveBeenCalledWith(
                '/api/users',
                expect.any(Object)
            );
        });

        it('should handle baseUrl without trailing slash and url without leading slash', async () => {
            configure({ baseUrl: '/api' });
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await get('users');

            expect(mockFetch).toHaveBeenCalledWith(
                '/api/users',
                expect.any(Object)
            );
        });

        it('should set default content type', async () => {
            configure({ contentType: 'text/plain' });
            mockFetch.mockResolvedValue(createMockResponse('ok', 200, 'OK', 'text/plain'));

            await get('/test');

            expect(mockFetch).toHaveBeenCalledWith(
                '/test',
                expect.objectContaining({
                    headers: { 'content-type': 'text/plain' },
                })
            );
        });

        it('should use jwt as default bearer token name', async () => {
            mockLocalStorage['jwt'] = 'test-token';
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await get('/users');

            const call = mockFetch.mock.calls[0];
            const headers = call[1].headers as Headers;
            expect(headers.get('Authorization')).toBe('Bearer test-token');
        });

        it('should use custom bearer token name', async () => {
            configure({ bearerTokenName: 'auth_token' });
            mockLocalStorage['auth_token'] = 'custom-token';
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await get('/users');

            const call = mockFetch.mock.calls[0];
            const headers = call[1].headers as Headers;
            expect(headers.get('Authorization')).toBe('Bearer custom-token');
        });

        it('should disable bearer token when set to null', async () => {
            configure({ bearerTokenName: null });
            mockLocalStorage['jwt'] = 'should-not-be-used';
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await get('/users');

            const call = mockFetch.mock.calls[0];
            const headers = call[1].headers;
            expect(headers).toEqual({ 'content-type': 'application/json' });
        });
    });

    describe('getAccessToken', () => {
        it('token_from_async_provider_is_sent_as_bearer', async () => {
            configure({ getAccessToken: async () => 'oidc-token' });
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await get('/users');

            const headers = mockFetch.mock.calls[0][1].headers as Headers;
            expect(headers.get('Authorization')).toBe('Bearer oidc-token');
        });

        it('provider_takes_precedence_over_the_localStorage_token', async () => {
            mockLocalStorage['jwt'] = 'stale-token';
            configure({ getAccessToken: () => 'fresh-token' });
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await get('/users');

            const headers = mockFetch.mock.calls[0][1].headers as Headers;
            expect(headers.get('Authorization')).toBe('Bearer fresh-token');
        });

        it('provider_returning_null_sends_the_request_without_a_token', async () => {
            mockLocalStorage['jwt'] = 'should-not-be-used';
            configure({ getAccessToken: () => null });
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await get('/users');

            const headers = mockFetch.mock.calls[0][1].headers;
            expect(headers).toEqual({ 'content-type': 'application/json' });
        });

        it('provider_failure_rejects_the_request_instead_of_sending_it', async () => {
            configure({
                getAccessToken: async () => {
                    throw new Error('session expired');
                },
            });

            await expect(get('/users')).rejects.toThrow('session expired');
            expect(mockFetch).not.toHaveBeenCalled();
        });
    });

    describe('onUnauthorized', () => {
        it('handler_receives_401_responses_and_caller_still_gets_the_response', async () => {
            const onUnauthorized = vi.fn();
            configure({ onUnauthorized });
            mockFetch.mockResolvedValue(createMockResponse('expired', 401, 'Unauthorized'));

            const response = await get('/users');

            expect(onUnauthorized).toHaveBeenCalledWith(response);
            expect(response.statusCode).toBe(401);
        });

        it('handler_is_not_called_for_forbidden_responses', async () => {
            const onUnauthorized = vi.fn();
            configure({ onUnauthorized });
            mockFetch.mockResolvedValue(createMockResponse('no', 403, 'Forbidden'));

            await get('/users');

            expect(onUnauthorized).not.toHaveBeenCalled();
        });
    });

    describe('setFetch', () => {
        it('should use custom fetch implementation', async () => {
            const customFetch = vi.fn().mockResolvedValue(createMockResponse({ custom: true }));
            setFetch(customFetch);

            await get('/test');

            expect(customFetch).toHaveBeenCalled();
            expect(mockFetch).not.toHaveBeenCalled();
        });
    });

    describe('request', () => {
        it('should return successful response with body', async () => {
            const responseBody = { id: 1, name: 'Test' };
            mockFetch.mockResolvedValue(createMockResponse(responseBody));

            const response = await request('/test', { method: 'GET' });

            expect(response.success).toBe(true);
            expect(response.statusCode).toBe(200);
            expect(response.body).toEqual(responseBody);
        });

        it('should cast body using as<T>()', async () => {
            interface User {
                id: number;
                name: string;
            }
            const responseBody = { id: 1, name: 'Test' };
            mockFetch.mockResolvedValue(createMockResponse(responseBody));

            const response = await request('/test', { method: 'GET' });
            const user = response.as<User>();

            expect(user.id).toBe(1);
            expect(user.name).toBe('Test');
        });

        it('should handle 204 No Content response', async () => {
            const response204 = {
                ok: true,
                status: 204,
                statusText: 'No Content',
                headers: new Headers(),
                json: async () => null,
                text: async () => '',
            } as Response;
            mockFetch.mockResolvedValue(response204);

            const response = await request('/test', { method: 'DELETE' });

            expect(response.success).toBe(true);
            expect(response.statusCode).toBe(204);
            expect(response.body).toBe(null);
        });

        it('html_response_body_is_returned_as_text', async () => {
            const html = '<div class="card">Jane</div>';
            mockFetch.mockResolvedValue(
                createMockResponse(html, 200, 'OK', 'text/html; charset=utf-8')
            );

            const response = await get('/partials/user-card');

            expect(response.body).toBe(html);
            expect(response.as<string>()).toBe(html);
        });

        it('plain_text_response_body_is_returned_as_text', async () => {
            mockFetch.mockResolvedValue(createMockResponse('pong', 200, 'OK', 'text/plain'));

            const response = await get('/ping');

            expect(response.as<string>()).toBe('pong');
        });

        it('json_suffix_content_types_are_parsed_as_json', async () => {
            const problem = { title: 'Validation failed' };
            mockFetch.mockResolvedValue(
                createMockResponse(problem, 200, 'OK', 'application/problem+json')
            );

            const response = await get('/orders');

            expect(response.body).toEqual(problem);
        });

        it('response_without_content_type_is_parsed_as_json', async () => {
            mockFetch.mockResolvedValue({
                ok: true,
                status: 200,
                statusText: 'OK',
                headers: new Headers(),
                json: async () => ({ id: 1 }),
                text: async () => '{"id":1}',
            } as Response);

            const response = await get('/users/1');

            expect(response.body).toEqual({ id: 1 });
        });

        it('should handle error response', async () => {
            const errorResponse = createMockResponse(
                'Not Found',
                404,
                'Not Found'
            );
            mockFetch.mockResolvedValue(errorResponse);

            const response = await request('/test', { method: 'GET' });

            expect(response.success).toBe(false);
            expect(response.statusCode).toBe(404);
            expect(response.statusReason).toBe('Not Found');
        });

        it('as_on_a_failed_response_says_to_check_success_first', async () => {
            const errorResponse = createMockResponse('Error', 500, 'Server Error');
            mockFetch.mockResolvedValue(errorResponse);

            const response = await request('/test', { method: 'GET' });

            expect(() => response.as()).toThrow('GET /test failed with status 500');
            expect(() => response.as()).toThrow('response.success');
        });

        it('as_on_a_failed_response_throws_an_HttpError_carrying_the_response', async () => {
            mockFetch.mockResolvedValue(createMockResponse('Error', 500, 'Server Error'));

            const response = await request('/test', { method: 'GET' });

            const error = catchError(() => response.as());
            expect(error).toBeInstanceOf(HttpError);
            expect((error as HttpError).response).toBe(response);
        });

        it('http_error_body_is_parsed_json_for_a_4xx_json_response', async () => {
            const conflict = { code: 'duplicate', field: 'email' };
            mockFetch.mockResolvedValue(createMockResponse(conflict, 409, 'Conflict'));

            const response = await post('/users', '{}');

            const error = catchError(() => response.as()) as HttpError;
            expect(error.body).toEqual(conflict);
        });

        it('http_error_body_is_parsed_for_problem_json_4xx_responses', async () => {
            const problem = { title: 'Invalid', status: 400 };
            mockFetch.mockResolvedValue(
                createMockResponse(problem, 400, 'Bad Request', 'application/problem+json')
            );

            const response = await post('/users', '{}');

            expect((catchError(() => response.as()) as HttpError).body).toEqual(problem);
        });

        it('http_error_body_stays_text_for_a_4xx_response_that_is_not_json', async () => {
            mockFetch.mockResolvedValue(
                createMockResponse('Already exists', 409, 'Conflict', 'text/plain')
            );

            const response = await post('/users', '{}');

            expect((catchError(() => response.as()) as HttpError).body).toBe('Already exists');
        });

        it('http_error_body_falls_back_to_text_when_4xx_json_cannot_be_parsed', async () => {
            mockFetch.mockResolvedValue(createMockResponse('{not json', 409, 'Conflict'));

            const response = await post('/users', '{}');

            const error = catchError(() => response.as());
            expect(error).toBeInstanceOf(HttpError);
            expect((error as HttpError).body).toBe('{not json');
        });

        it('http_error_body_stays_text_for_a_5xx_json_response', async () => {
            mockFetch.mockResolvedValue(createMockResponse({ trace: 'x' }, 500, 'Server Error'));

            const response = await get('/users');

            expect((catchError(() => response.as()) as HttpError).body).toBe('{"trace":"x"}');
        });

        it('should not add Authorization header if already present', async () => {
            mockLocalStorage['jwt'] = 'test-token';
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            const existingHeaders = new Headers();
            existingHeaders.set('Authorization', 'Bearer existing-token');

            await request('/users', {
                method: 'GET',
                headers: existingHeaders,
            });

            const call = mockFetch.mock.calls[0];
            const headers = call[1].headers as Headers;
            expect(headers.get('Authorization')).toBe('Bearer existing-token');
        });

        it('request_without_options_still_sends_the_bearer_token', async () => {
            mockLocalStorage['jwt'] = 'test-token';
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await request('/users');

            const headers = mockFetch.mock.calls[0][1].headers as Headers;
            expect(headers.get('Authorization')).toBe('Bearer test-token');
        });
    });

    describe('get', () => {
        it('should make GET request', async () => {
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));

            await get('/users');

            expect(mockFetch).toHaveBeenCalledWith(
                '/users',
                expect.objectContaining({ method: 'GET' })
            );
        });

        it('should append query string parameters', async () => {
            mockFetch.mockResolvedValue(createMockResponse([]));

            await get('/users', { page: '1', limit: '10' });

            expect(mockFetch).toHaveBeenCalledWith(
                '/users?page=1&limit=10',
                expect.any(Object)
            );
        });

        it('should append query string to existing query', async () => {
            mockFetch.mockResolvedValue(createMockResponse([]));

            await get('/users?sort=asc', { page: '1' });

            expect(mockFetch).toHaveBeenCalledWith(
                '/users?sort=asc&page=1',
                expect.any(Object)
            );
        });

        it('should use default content-type application/json', async () => {
            mockFetch.mockResolvedValue(createMockResponse({}));

            await get('/test');

            expect(mockFetch).toHaveBeenCalledWith(
                '/test',
                expect.objectContaining({
                    headers: { 'content-type': 'application/json' },
                })
            );
        });

        it('should use provided options', async () => {
            mockFetch.mockResolvedValue(createMockResponse({}));

            await get('/test', undefined, {
                headers: { 'X-Custom': 'value' },
            });

            expect(mockFetch).toHaveBeenCalledWith(
                '/test',
                expect.objectContaining({
                    method: 'GET',
                    headers: { 'X-Custom': 'value' },
                })
            );
        });
    });

    describe('post', () => {
        it('should make POST request with body', async () => {
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));
            const data = JSON.stringify({ name: 'Test' });

            await post('/users', data);

            expect(mockFetch).toHaveBeenCalledWith(
                '/users',
                expect.objectContaining({
                    method: 'POST',
                    body: data,
                })
            );
        });

        it('should use default content-type application/json', async () => {
            mockFetch.mockResolvedValue(createMockResponse({}));

            await post('/test', '{}');

            expect(mockFetch).toHaveBeenCalledWith(
                '/test',
                expect.objectContaining({
                    headers: { 'content-type': 'application/json' },
                })
            );
        });

        it('should use provided options', async () => {
            mockFetch.mockResolvedValue(createMockResponse({}));

            await post('/test', '{}', {
                headers: { 'X-Custom': 'value' },
            });

            expect(mockFetch).toHaveBeenCalledWith(
                '/test',
                expect.objectContaining({
                    method: 'POST',
                    body: '{}',
                    headers: { 'X-Custom': 'value' },
                })
            );
        });
    });

    describe('put', () => {
        it('should make PUT request with body', async () => {
            mockFetch.mockResolvedValue(createMockResponse({ id: 1 }));
            const data = JSON.stringify({ name: 'Updated' });

            await put('/users/1', data);

            expect(mockFetch).toHaveBeenCalledWith(
                '/users/1',
                expect.objectContaining({
                    method: 'PUT',
                    body: data,
                })
            );
        });

        it('should use default content-type application/json', async () => {
            mockFetch.mockResolvedValue(createMockResponse({}));

            await put('/test', '{}');

            expect(mockFetch).toHaveBeenCalledWith(
                '/test',
                expect.objectContaining({
                    headers: { 'content-type': 'application/json' },
                })
            );
        });

        it('should use provided options', async () => {
            mockFetch.mockResolvedValue(createMockResponse({}));

            await put('/test', '{}', {
                headers: { 'X-Custom': 'value' },
            });

            expect(mockFetch).toHaveBeenCalledWith(
                '/test',
                expect.objectContaining({
                    method: 'PUT',
                    body: '{}',
                    headers: { 'X-Custom': 'value' },
                })
            );
        });
    });

    describe('del', () => {
        it('should make DELETE request', async () => {
            mockFetch.mockResolvedValue(createMockResponse(null, 204, 'No Content'));

            await del('/users/1');

            expect(mockFetch).toHaveBeenCalledWith(
                '/users/1',
                expect.objectContaining({
                    method: 'DELETE',
                })
            );
        });

        it('should use default content-type application/json', async () => {
            mockFetch.mockResolvedValue(createMockResponse({}));

            await del('/test');

            expect(mockFetch).toHaveBeenCalledWith(
                '/test',
                expect.objectContaining({
                    headers: { 'content-type': 'application/json' },
                })
            );
        });

        it('should use provided options', async () => {
            mockFetch.mockResolvedValue(createMockResponse({}));

            await del('/test', {
                headers: { 'X-Custom': 'value' },
            });

            expect(mockFetch).toHaveBeenCalledWith(
                '/test',
                expect.objectContaining({
                    method: 'DELETE',
                    headers: { 'X-Custom': 'value' },
                })
            );
        });
    });

    describe('HttpError', () => {
        it('should create error with response', () => {
            const response: HttpResponse = {
                statusCode: 404,
                statusReason: 'Not Found',
                success: false,
                contentType: 'application/json',
                body: 'Resource not found',
                charset: null,
                as: () => {
                    throw new Error('No response received');
                },
            };

            const error = new HttpError(response);

            expect(error.message).toBe('Not Found');
            expect(error.response).toBe(response);
            expect(error).toBeInstanceOf(Error);
        });
    });
});

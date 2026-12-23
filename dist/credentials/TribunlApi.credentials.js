'use strict';

class TribunlApi {
  constructor() {
    this.name = 'tribunlApi';
    this.displayName = 'Tribunl API';
    this.documentationUrl = 'https://thetribunl.com/docs';
    this.properties = [
      {
        displayName: 'API Key',
        name: 'apiKey',
        type: 'string',
        typeOptions: { password: true },
        default: '',
        required: true,
        description: 'Tribunl API key from your Tribunl account. Stored by n8n as a credential.',
      },
      {
        displayName: 'Base URL',
        name: 'baseUrl',
        type: 'string',
        default: 'https://a2a.thetribunl.com',
        required: true,
        description: 'Tribunl bridge base URL. Keep the default unless Tribunl gives you another one.',
      },
    ];
    this.test = {
      request: {
        baseURL: '={{$credentials.baseUrl}}',
        url: '/health',
        method: 'GET',
      },
    };
  }
}

module.exports = { TribunlApi };

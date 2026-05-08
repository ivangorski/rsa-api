## API de Sessões WhatsApp – Documentação de Endpoints

Esta API expõe endpoints HTTP baseados em `express` para gerenciar **sessões do WhatsApp Web** e enviar mensagens, além de utilitários de mídia e auditoria.

Todas as rotas abaixo são montadas **sem prefixo** (ex.: `app.use(require('./routeSession'))`), portanto os caminhos são exatamente os listados aqui.

---

## Autenticação

Alguns endpoints exigem autenticação por **Bearer Token**, armazenado junto à sessão.

- **Cabeçalho obrigatório nos endpoints protegidos**:

```http
Authorization: Bearer <TOKEN_DA_SESSAO>
Content-Type: application/json
```

- O token da sessão é retornado na criação (`POST /new`) e deve ser reaproveitado em todos os endpoints que usam `:id` com `auth`.

- Erros possíveis de autenticação/autorização:
  - `401` – `{ "error": "Token ausente" }`
  - `403` – `{ "error": "Token inválido" }`
  - `404` – `{ "error": "Sessão não encontrada" }`

---

## 1. Criar nova sessão

- **Método**: `POST`
- **Rota**: `/new`
- **Autenticação**: **não exige** Bearer (é onde o token é gerado)

### Request (JSON)

```json
{
  "webhook": "https://minhaapp.com/webhook-receptor"
}
```

- **webhook** (opcional, `string`): URL que receberá eventos da sessão (mensagens recebidas, status, etc.).  
  - Se informado, será usado pelo servidor para chamar `POST` nessa URL sempre que ocorrerem eventos (ver seção **Webhook de Eventos**).

### Response (200 – JSON)

```json
{
  "sessionId": "c2f3a9c4-2b60-4a3e-9c59-7ef235b80eb5",
  "token": "c1a2b3c4d5e6f7..."
}
```

- **sessionId**: identificador único da sessão (UUID).
- **token**: Bearer token a ser usado nos demais endpoints protegidos dessa sessão.

---

## 2. Consultar status da sessão

- **Método**: `GET`
- **Rota**: `/session/:id/status`
- **Autenticação**: **não exige** Bearer

### Parâmetros de rota

- `:id` – `sessionId` retornado em `/new`.

### Response (200 – JSON)

```json
{
  "status": "CONNECTED",
  "qr": "data:image/png;base64,iVBORw0KGgoAAA..."
}
```

- **status** (`string`):
  - Valores típicos:
    - `"INIT"`
    - `"QR_READY"`
    - `"CONNECTED"`
    - `"DISCONNECTED"`
- **qr** (`string | null`): QR Code em Data URL (base64) para ser exibido ao usuário durante o processo de conexão.  
  - Normalmente presente enquanto a sessão está aguardando leitura de QR.

### Erros

- `404` – `{ "error": "not found" }` (sessão não existe)

---

## 3. Enviar mensagem (fila assíncrona)

- **Método**: `POST`
- **Rota**: `/session/:id/send`
- **Autenticação**: **exige** Bearer

### Parâmetros de rota

- `:id` – `sessionId`.

### Request (JSON)

```json
{
  "number": "5511999998888",
  "message": "Olá, mundo!",
  "url": "https://meus-arquivos.com/arquivo.pdf",
  "mimetype": "application/pdf"
}
```

- **number** (obrigatório, `string`): número do WhatsApp.  
  - Pode ser:
    - Apenas números: `"5511999998888"` (o servidor converte para `5511999998888@c.us`), ou
    - JID completo: `"5511999998888@c.us"`.
- **message** (opcional se `url` for usado, `string`): texto da mensagem.
- **url** (opcional, `string`): URL de um arquivo a ser baixado e enviado como mídia.  
  - O servidor baixa o conteúdo via HTTP/HTTPS.
- **mimetype** (opcional, `string`): Content-Type da mídia.  
  - Se não informado, o servidor tenta usar o `content-type` retornado pelo download.

> Observação: Se `url` não for informado, o servidor envia uma mensagem apenas de texto (`message`).

### Comportamento interno

- O servidor adiciona um job na fila interna da sessão:
  - Faz o `resolveChatId(number)` (normaliza `number` para JID).
  - Se houver `url`, baixa o arquivo, converte para `MessageMedia` e envia.
  - Caso falhe, tenta reenviar até 3 vezes.
  - Para cada envio bem-sucedido, dispara um webhook `message_sent`.

### Response (200 – JSON)

```json
{
  "queued": true
}
```

Indica apenas que o job foi enfileirado; o envio real e o resultado são comunicados via webhook.

---

## 4. Enviar evento de digitação / visto / gravação

- **Método**: `POST`
- **Rota**: `/session/:id/event`
- **Autenticação**: **exige** Bearer

### Parâmetros de rota

- `:id` – `sessionId`.

### Request (JSON)

```json
{
  "number": "5511999998888",
  "type": "typing"
}
```

- **number** (obrigatório, `string`): número do WhatsApp (mesmo formato de `/send`).
- **type** (obrigatório, `string`):
  - `"typing"` – envia estado de **digitando**.
  - `"recording"` – envia estado de **gravando áudio**.
  - `"seen"` – marca como **visto**.

### Response (200 – JSON, em caso de sucesso)

```json
{
  "success": true
}
```

### Erros

- `404` – `{ "error": "Sessão não encontrada" }`
- `500` – `{ "error": "<mensagem de erro interno>" }`

---

## 5. Logout da sessão

- **Método**: `POST`
- **Rota**: `/session/:id/logout`
- **Autenticação**: **exige** Bearer

### Parâmetros de rota

- `:id` – `sessionId`.

### Comportamento

- Chama `client.logout()` e `client.destroy()` da sessão correspondente.
- Remove a sessão da memória e atualiza o arquivo `sessions.json`.

### Response (200 – JSON)

```json
{
  "success": true
}
```

### Erros

- `404` – `{ "error": "Sessão não encontrada" }`
- `500` – `{ "error": "<mensagem de erro interno>" }`

---

## 6. Refresh / Reconnect da sessão

- **Método**: `POST`
- **Rota**: `/session/:id/refresh`
- **Autenticação**: **exige** Bearer

### Parâmetros de rota

- `:id` – `sessionId`.

### Comportamento

- Localiza a sessão antiga.
- Tenta destruir o `client` atual.
- Remove a sessão anterior.
- Chama `createSession(id, token, webhook)` reaproveitando o **mesmo token** e o **mesmo webhook**.

### Response (200 – JSON)

```json
{
  "success": true,
  "status": "INIT"
}
```

- **status**: estado atual da nova sessão (mesmos valores possíveis da seção de status).

### Erros

- `404` – `{ "error": "Sessão não encontrada" }`
- `500` – `{ "error": "<mensagem de erro interno>" }`

---

## 7. Listar sessões (admin)

- **Método**: `GET`
- **Rota**: `/admin`
- **Autenticação**: **não há** proteção adicional no código (considere proteger via proxy, firewall ou middleware adicional em produção).

### Response (200 – JSON)

```json
[
  {
    "sessionId": "c2f3a9c4-2b60-4a3e-9c59-7ef235b80eb5",
    "status": "CONNECTED"
  },
  {
    "sessionId": "a1b2c3d4-e5f6-7890-abcd-ef1234567890",
    "status": "QR_READY"
  }
]
```

---

## 8. Auditoria visual de sessões

### 8.1. Listar screenshots de abas (HTML)

- **Método**: `GET`
- **Rota**: `/audit`
- **Autenticação**: não há no código (idealmente proteger em ambiente real).

### Response (200 – HTML)

- Gera uma página HTML com:
  - Lista de sessões ativas.
  - Para cada sessão, quantidade de abas (`Tabs`) abertas no navegador interno.
  - Screenshots (`<img>`) de cada aba.

> Internamente, para cada aba é gerado um arquivo `audit_<sessionId>_<index>.png` no diretório do servidor.

### 8.2. Servir arquivo de screenshot

- **Método**: `GET`
- **Rota**: `/audit-file/:file`

#### Parâmetros de rota

- `:file` – nome do arquivo gerado (ex.: `audit_c2f3a9c4-2b60-4a3e-9c59-7ef235b80eb5_0.png`).

### Response

- Retorna o arquivo de imagem correspondente.

---

## 9. Upload e conversão de mídia

- **Método**: `POST`
- **Rota**: `/media`
- **Autenticação**: não há no código (avalie proteger).
- **Content-Type**: `multipart/form-data`

### Campos do formulário

- **file** (obrigatório): arquivo binário enviado no corpo da requisição.

### Comportamento

1. Se nenhum arquivo for enviado, retorna `400`.
2. Se for um tipo de mídia com `mimetype` iniciando por `"audio"`:
   - Converte o áudio para **OGG/Opus** (mono, 48kHz, bitrate 32k, aplicação `voip`), usando `ffmpeg`.
   - O `mimetype` final passa a ser `audio/ogg`.
3. Faz upload do buffer final (original ou convertido) por meio de `uploadBase64` (armazenamento externo, ex.: GCS).

### Response (200 – JSON)

```json
{
  "url": "https://storage.meu-bucket.com/path/arquivo.ogg",
  "mimetype": "audio/ogg"
}
```

### Erros

- `400` – `{ "error": "Arquivo não enviado" }`
- `500` – `{ "error": "Falha na conversão" }` ou outra mensagem interna.

---

## 10. Webhook de eventos (callback para sua aplicação)

Sempre que configurado um `webhook` na criação da sessão (`POST /new`), o servidor faz chamadas `POST` para essa URL com `Content-Type: application/json`.

**Tipos de eventos suportados:**
- `message` – Mensagens recebidas
- `message_status` – Status de entrega/leitura de mensagens
- `message_sent` – Confirmação de mensagens enviadas
- `session_status` – Mudanças no status da sessão (QR, conectado, desconectado)
- `presence` – Status de presença de contatos (digitando, online, etc.)
- `event_sent` – Confirmação de ações enviadas (typing, recording, seen)

### 10.1. Evento de mensagem recebida/enviada

- **Tipo de event**: `"message"`

```json
{
  "event": "message",
  "sessionId": "c2f3a9c4-2b60-4a3e-9c59-7ef235b80eb5",
  "data": {
    "messageId": "ABCD1234E...",
    "timestamp": 1714760923,
    "fromMe": false,
    "isGroup": true,
    "participantPhone": "5511999997777",
    "participantJid": "5511999997777@c.us",
    "participantName": "Fulano da Silva",
    "contact": {
      "jid": "5511988886666-1234567890@g.us",
      "phone": null,
      "name": "Grupo de Teste"
    },
    "body": "Mensagem de teste",
    "type": "chat",
    "mediaUrl": null
  }
}
```

- **fromMe**: `true` se a mensagem foi enviada pela própria sessão.
- **isGroup**: `true` se a mensagem pertence a um grupo.
- **participant***: informações do autor dentro de um grupo.
- **contact**: representa o chat (grupo ou contato 1:1).
- **type**: tipo de mensagem (ex.: `"chat"`, `"image"`, `"ptt"`, etc., conforme `whatsapp-web.js`).
- **mediaUrl**: URL de mídia persistida (para mensagens com mídia que o servidor subir via `uploadBase64`), ou `null`.

### 10.2. Evento de status de mensagem (ACK)

- **Tipo de event**: `"message_status"`

```json
{
  "event": "message_status",
  "sessionId": "c2f3a9c4-2b60-4a3e-9c59-7ef235b80eb5",
  "data": {
    "messageId": "ABCD1234E...",
    "status": "delivered"
  }
}
```

- **status**:
  - `"sent"` – mensagem enviada.
  - `"delivered"` – entregue.
  - `"read"` – lida.
  - `"pending"` – valor padrão para outros casos.

### 10.3. Evento de mensagem enviada pela fila interna

- **Tipo de event**: `"message_sent"`

```json
{
  "event": "message_sent",
  "sessionId": "c2f3a9c4-2b60-4a3e-9c59-7ef235b80eb5",
  "data": {
    "messageId": "ABCD1234E...",
    "number": "5511999998888",
    "mediaUrl": "https://meus-arquivos.com/arquivo.pdf"
  }
}
```

### 10.4. Evento de status da sessão

- **Tipo de event**: `"session_status"`

```json
{
  "event": "session_status",
  "sessionId": "c2f3a9c4-2b60-4a3e-9c59-7ef235b80eb5",
  "data": {
    "status": "CONNECTED"
  }
}
```

- **status**:
  - `"QR_READY"` – QR code gerado para autenticação (inclui campo `qr` com data URL).
  - `"CONNECTED"` – Sessão autenticada e conectada.
  - `"DISCONNECTED"` – Sessão desconectada.

### 10.5. Evento de presença de contato

- **Tipo de event**: `"presence"`

```json
{
  "event": "presence",
  "sessionId": "c2f3a9c4-2b60-4a3e-9c59-7ef235b80eb5",
  "data": {
    "jid": "5511999998888@c.us",
    "status": "typing",
    "rawStatus": "composing"
  }
}
```

- **status** (mapeado):
  - `"typing"` – Contato está digitando.
  - `"recording"` – Contato está gravando áudio.
  - `"online"` – Contato está online.
  - `"offline"` – Contato está offline.
- **rawStatus**: Status bruto do whatsapp-web.js.

### 10.6. Evento de ação enviada

- **Tipo de event**: `"event_sent"`

```json
{
  "event": "event_sent",
  "sessionId": "c2f3a9c4-2b60-4a3e-9c59-7ef235b80eb5",
  "data": {
    "number": "5511999998888",
    "type": "typing"
  }
}
```

- Enviado após executar uma ação via `POST /session/:id/event`.
- **type**: Mesmo valor enviado na requisição (`"typing"`, `"recording"`, `"seen"`).

---

## 11. Resumo rápido dos endpoints

- **Sessões**
  - `POST /new` – cria sessão, retorna `sessionId` e `token`.
  - `GET /session/:id/status` – status da sessão + QR.
  - `POST /session/:id/send` – enfileira envio de mensagem/mídia.
  - `POST /session/:id/event` – envia eventos de digitação/gravação/visto.
  - `POST /session/:id/logout` – faz logout e destrói a sessão.
  - `POST /session/:id/refresh` – recria o client da sessão.

- **Admin / Auditoria**
  - `GET /admin` – lista sessões e status.
  - `GET /audit` – página HTML com screenshots das sessões.
  - `GET /audit-file/:file` – retorna arquivo de screenshot.

- **Mídia**
  - `POST /media` – upload de arquivo (converte áudio em OGG/Opus e faz upload), retorna `url` e `mimetype`.


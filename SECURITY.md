# Segurança

## Modelo

O Terraflow é um site estático. Projetos são editados apenas na memória da aba e salvos no `localStorage` do próprio navegador; nada é enviado pela rede, exceto quando você usa o agente (abaixo). O código Terraform é gerado localmente. O app nunca pede token do GitHub nem credencial do Google ou da AWS: o módulo gerado lê `GITHUB_TOKEN` e as credenciais do Google e da AWS só quando você roda o Terraform, e os modelos GitHub → Google Cloud e GitHub → AWS usam OIDC (Workload Identity Federation e provider OIDC do IAM), sem chaves.

### Agente (opcional)

O painel **Agente** usa a chave da API da Anthropic **do próprio usuário** e chama `https://api.anthropic.com` direto do navegador (SDK oficial com `dangerouslyAllowBrowser`). Não existe servidor do Terraflow no caminho: a chave e o conteúdo do projeto vão só para a Anthropic, e o uso é cobrado na conta do usuário. O painel avisa isso antes de pedir a chave.

- **Chave**: por padrão só em memória (some ao fechar a aba). Opcionalmente fica no `localStorage` cifrada com AES-GCM, chave derivada da senha com PBKDF2-SHA256 (600 mil iterações). Isso protege contra cópia do disco ou do perfil, não contra script rodando na página — por isso a CSP e a regra de não usar `innerHTML` continuam sendo a defesa principal. A chave nunca entra no projeto, no JSON exportado nem no `.zip` (teste em `tests/agent.test.ts`). Recomende ao usuário uma chave dedicada, num workspace com limite de gasto.
- **Rede**: com o agente ligado (`VITE_AGENT_ENABLED=true`), a CSP passa a `connect-src 'self' https://api.anthropic.com` e nada mais. O agente não tem ferramentas de rede (sem web fetch/search nem MCP); um texto malicioso dentro de um projeto importado não tem para onde mandar dados.
- **Ferramentas**: o agente só altera um **rascunho**. Toda alteração passa pelos mesmos filtros da importação (`sanitizeValues`, `parseProject`): atributos desconhecidos, tipos errados, `__proto__` e referências a recursos inexistentes ou de tipo errado são descartados e informados ao modelo. O HCL continua gerado só por `generate()`, com o escape de `${`/`%{`. O usuário vê o resumo das mudanças e decide aplicar ou descartar; se editou o projeto no meio, o rascunho não pode ser aplicado.
- **Limites**: no máximo `VITE_AGENT_MAX_TURNS` chamadas ao modelo por pedido, botão de parar (`AbortController`), resposta cortada nunca executa ferramentas, resultados de ferramenta truncados em 24 mil caracteres.
- **Prompt injection**: o system prompt trata nomes, descrições e valores do projeto como dados. O texto do modelo é renderizado como texto puro pelo React.
- **Chave de desenvolvimento**: `VITE_DEV_ANTHROPIC_API_KEY` só é lida de `.env.development.local` (ignorado pelo git) e só quando `import.meta.env.DEV` é verdadeiro. O build de produção **falha** se qualquer variável `VITE_*` com nome de segredo estiver definida, e `scripts/check-dist-secrets.mjs` varre o `dist/` atrás de `sk-ant-` depois do build.

## Medidas

**No navegador**
- Content-Security-Policy (via `<meta>`, pois o GitHub Pages não permite cabeçalhos): `default-src 'none'`, scripts e estilos só da própria origem, `connect-src 'self'` (mais `https://api.anthropic.com` com o agente ligado), `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`. Conexões a outros domínios são bloqueadas.
- `referrer` desativado; nenhum script, fonte ou imagem de terceiros. Links para a documentação do Terraform Registry abrem com `rel="noopener noreferrer"`.
- Todo conteúdo é renderizado como texto pelo React — sem `innerHTML`/`dangerouslySetInnerHTML`. O realce de sintaxe gera elementos React, não HTML.
- **Injeção em HCL**: todo valor digitado passa por `quote()`/`heredoc()` (`src/core/hcl.ts`), que escapam aspas, barras, caracteres de controle e as sequências `${` e `%{`. Um valor nunca vira expressão Terraform. Nomes de recursos e chaves são validados por regex. Coberto por testes.
- **Importação de projetos**: limite de 2 MB, JSON validado campo a campo contra o catálogo (atributos desconhecidos e tipos errados são descartados, chaves `__proto__` ignoradas, referências conferidas), limites de quantidade de recursos, itens e tamanho de texto. O mesmo vale para o que está salvo no `localStorage`.
- O `.zip` é montado localmente e recusa caminhos absolutos ou com `..`.

**Versão do provider**
- O catálogo é conferido por teste contra o schema oficial extraído com `terraform providers schema -json` da versão fixada; o `.terraform.lock.hcl` gerado traz hashes para 5 plataformas, então o `terraform init` recusa binários adulterados.

**Na cadeia de build**
- Actions fixadas por SHA; `permissions` mínimas; `persist-credentials: false`.
- `npm ci --ignore-scripts` + `.npmrc` com `ignore-scripts=true`; `npm audit signatures` e `npm audit` no CI.
- CodeQL, Dependency Review em PRs e Dependabot com período de espera de 7 dias.

**Limitações conhecidas**
- `frame-ancestors` não funciona em `<meta>`; como o app não tem sessão nem ações sensíveis, o risco de clickjacking é baixo.

## Reportar vulnerabilidades

Use **Security → Report a vulnerability** (GitHub Private Vulnerability Reporting). Não abra issues públicas para falhas de segurança.

# Segurança

## Modelo

O Terraflow é um site estático. Projetos são editados apenas na memória da aba e salvos no `localStorage` do próprio navegador; nada é enviado pela rede. O código Terraform é gerado localmente. O app nunca pede token do GitHub nem credencial do Google ou da AWS: o módulo gerado lê `GITHUB_TOKEN` e as credenciais do Google e da AWS só quando você roda o Terraform, e os modelos GitHub → Google Cloud e GitHub → AWS usam OIDC (Workload Identity Federation e provider OIDC do IAM), sem chaves.

## Medidas

**No navegador**
- Content-Security-Policy (via `<meta>`, pois o GitHub Pages não permite cabeçalhos): `default-src 'none'`, scripts e estilos só da própria origem, `connect-src 'self'`, `object-src 'none'`, `base-uri 'none'`, `form-action 'none'`. Conexões a outros domínios são bloqueadas.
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

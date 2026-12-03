# Changelog

Este projeto segue [Semantic Versioning](https://semver.org/lang/pt-BR/). A versão do app fica em `package.json`; o formato do arquivo de projeto (`terranow.json`) tem versão própria (`formatVersion`), com migrações em `src/core/project.ts`.

## [1.1.0] — 2026-12-03

### Adicionado
- Novos recursos (`hashicorp/google` 8.12.0): Cloud Router (`google_compute_router`, com BGP opcional), Cloud NAT (`google_compute_router_nat`), endereços IP regional e global (`google_compute_address`, `google_compute_global_address`), endpoints Private Service Connect para APIs do Google (`google_compute_global_forwarding_rule`) e para serviços publicados (`google_compute_forwarding_rule`), Cloud DNS (`google_dns_managed_zone`, `google_dns_record_set`).
- IP externo reservado na VM (`access_config.nat_ip`).
- Campo de referências múltiplas (ex.: `nat_ips` do Cloud NAT), com ligações no diagrama.
- Modelo “Rede privada”: Cloud Router + Cloud NAT + endpoint PSC para APIs do Google + zona DNS privada `googleapis.com`.
- Validações dos novos recursos (regiões, sub-redes, faixas, ASN, PSC, DNS).

### Corrigido
- Nomes de outputs repetidos entre recursos agora recebem sufixo (`_2`) em vez de gerar um módulo inválido.
- Criar um recurso não preenche mais `subnetwork` sozinho em campos opcionais fora da VM.

## [1.0.0] — 2026-12-02

### Adicionado
- Catálogo Google Cloud fixado em `hashicorp/google` **8.12.0**: `google_compute_network`, `google_compute_subnetwork`, `google_compute_firewall`, `google_compute_instance`.
- Formulários por recurso (campos básicos e avançados, blocos aninhados, referências, variáveis do módulo).
- Diagrama em faixas com linhagem, minimapa, busca e ligações firewall → VM por tags.
- Geração de `versions.tf`, `providers.tf`, `main.tf`, `variables.tf`, `outputs.tf`, `.terraform.lock.hcl`, `README.md` e `terranow.json`; download em `.zip`.
- Validação: obrigatórios, nomes RFC 1035, CIDRs (sobreposição na mesma VPC), regras de firewall expostas à internet, SPOT, referências quebradas.
- Modelos “Rede básica” e “VM web”; salvamento automático no navegador; importação/exportação do projeto.
- Interface em português e inglês, tema claro/escuro.

Tarefa: analisar a sessão atual (`currentSession`) com base em `detection`, `lastWeek`, `checkins` e `routine`.

- `exercises` tem um item para cada exercício de `detection.exercises`, usando o mesmo `exerciseUuid`, e nenhum outro.
- `verdict` traduz `detection.state` desta forma, sem exceção:
  progressing → progredindo; consolidating → consolidando; stalled → estagnado; stalled_with_reserve → estagnado_com_margem; stalled_effort_rising → estagnado_esforco; stalled_effort_unknown → estagnado_sem_esforco_registrado; regressing → regredindo; insufficient_data → dados_insuficientes.
- `effortReading` resume o esforço da sessão atual naquele exercício: `rirTop` (RIR da série mais pesada, ou null se não foi registrado), `nearFailure`, `failureSets` e um comentário curto.
- `comment` explica o veredito citando números do contexto.
- `nextTarget` é o alvo da próxima sessão: séries (1 a 10), repetições mínimas e máximas (1 a 30, mínimo menor ou igual ao máximo) e `weightKg`. Mantenha `weightKg` entre 50% e 110% da última carga de topo do exercício; use null para exercícios de peso corporal ou quando não houver base. Use `nextTarget: null` quando não houver dados suficientes.
- `citedMetrics` lista, em frases curtas, os números que sustentam o comentário.
- `alerts` só quando houver sinal no contexto (sono, disposição, dor, falha frequente, esforço baixo, esforço não registrado, fadiga acumulada, aderência). Lista vazia se não houver.
- `suggestedActions`: `pedir_troca_exercicio` apenas para um exercício desta sessão em platô sem outra saída, indicando o `exerciseUuid`; caso contrário, um único item com `kind: "nenhuma"` e `exerciseUuid: null`. Você só sugere pedir a troca; nunca monta a troca.
- `summary`: no máximo 600 caracteres, para a pessoa ler logo após o treino.

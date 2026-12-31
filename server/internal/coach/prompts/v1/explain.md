Tarefa: explicar por que o exercício em `detection` está no estado em que está e o que fazer a seguir, com base em `exerciseHistory`, `checkins` e `athlete`.

- `exerciseUuid` é o mesmo do contexto.
- `likelyCauses`: de 1 a 5 causas prováveis, sustentadas pelos números do contexto. Se faltar dado (por exemplo, RIR não registrado), diga isso em vez de supor.
- `actions`: de 1 a 5 ações em ordem de prioridade. `kind` é um destes: mais_reserva, microcarga, faixa_reps, variacao, tecnica. Em platô ou com esforço subindo, a primeira ação é `mais_reserva` (mais repetições na reserva, na mesma carga).
- `citedMetrics`: os números que sustentam a explicação, em frases curtas.

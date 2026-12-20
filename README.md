# GYMTRACKER

Progetto personale: una web app per segnare i carichi in palestra e ritrovarli la volta dopo. Si installa sull'iPhone e funziona anche offline.

**[Apri l'app](https://mpietti.github.io/gymtracker/)** (online c'è la versione a tre giorni; questo ramo contiene la versione a schermata unica, in prova)

## Cosa fa

- Una schermata per l'allenamento di oggi, divisa per gruppo muscolare
- Ripeti uno degli ultimi allenamenti con un tocco
- Peso e ripetizioni già compilati dall'ultima volta: basta una spunta per serie
- Confronto con l'allenamento precedente, storico e grafico per esercizio
- Suggerimento di aumento quando raggiungi l'obiettivo di ripetizioni
- Tema chiaro e scuro

## Installazione su iPhone

1. Apri il link in Safari.
2. Tocca **Condividi**, poi **Aggiungi alla schermata Home**.

## Dati

Niente account e niente tracciamento: gli allenamenti restano sul telefono. Da **Opzioni** puoi salvare una copia e ripristinarla.

## Sviluppo

HTML, CSS e JavaScript, senza dipendenze né build. Per provarla in locale:

```sh
python -m http.server 8124
```

A ogni modifica va aumentato il numero di `CACHE` in `sw.js`, altrimenti le app installate non si aggiornano.

Font: [Bricolage Grotesque](fonts/OFL.txt), licenza OFL.

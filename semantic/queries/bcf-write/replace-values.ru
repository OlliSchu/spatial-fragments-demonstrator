DELETE { @subject@ @predicate@ ?old . }
INSERT {
@triples@
}
WHERE { OPTIONAL { @subject@ @predicate@ ?old . } }

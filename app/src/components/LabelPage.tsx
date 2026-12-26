import { Suspense, useRef, useState } from "react";
import { Await, useRouteLoaderData } from "react-router-dom";
import {
  Alert,
  Box,
  Button,
  CircularProgress,
  Container,
  Paper,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TableRow,
  TextField,
  Typography,
} from "@mui/material";
import { collectTags } from "../models/links";
import { parseLinkJson, scoreLink } from "../models/label";
import type { LabelResult } from "../models/label";
import type { LinkRecord, RootLoaderData } from "../types";
import Loading from "./Loading";

function LabelExperience({ links }: { links: readonly LinkRecord[] }) {
  const tags = collectTags(links);
  const [linkJson, setLinkJson] = useState("");
  const [tagSlugs, setTagSlugs] = useState("");
  const [result, setResult] = useState<LabelResult | null>(null);
  const [error, setError] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);

  async function submit(): Promise<void> {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setError("");
    setResult(null);
    try {
      const link = parseLinkJson(linkJson);
      const selected = tagSlugs.split(/[,\s]+/).map((value) => value.trim()).filter(Boolean);
      const scored = await scoreLink({
        link,
        tags,
        ...(selected.length > 0 ? { tagKeys: selected } : {}),
      });
      setResult(scored);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not score this Link.");
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  }

  const scores = result
    ? [...result.tags].sort((left, right) => right.score - left.score || left.label.localeCompare(right.label))
    : [];

  return (
    <Container maxWidth="lg" sx={{ py: 4 }}>
      <Paper elevation={2} sx={{ p: 3 }}>
        <Typography variant="h4" component="h1" sx={{ fontWeight: 600, mb: 1 }}>
          Labeller
        </Typography>
        <Typography color="text.secondary" sx={{ mb: 3 }}>
          Paste one Link as JSON to score its relevance to the current tags. No Link or tag is changed.
        </Typography>
        <Stack spacing={2}>
          <TextField
            label="Link JSON"
            multiline
            minRows={8}
            value={linkJson}
            onChange={(event) => setLinkJson(event.target.value)}
            placeholder='{"name":"Example","url":"https://example.com","description":"...","keywords":["AI"]}'
            fullWidth
          />
          <TextField
            label="Tag slugs (optional)"
            value={tagSlugs}
            onChange={(event) => setTagSlugs(event.target.value)}
            helperText={`Separate slugs with commas or spaces. Leave blank to score all ${tags.length} current tags.`}
            fullWidth
          />
          <Box>
            <Button variant="contained" onClick={submit} disabled={submitting}>
              Score tags
            </Button>
          </Box>
          {submitting && (
            <Stack direction="row" spacing={1} sx={{ alignItems: "center" }} role="status">
              <CircularProgress size={20} />
              <Typography>Scoring tags with Jev...</Typography>
            </Stack>
          )}
          {error && <Alert severity="error">{error}</Alert>}
        </Stack>
        {result && (
          <Box sx={{ mt: 4 }}>
            <Typography variant="h6" gutterBottom>
              Scored {scores.length} tags
            </Typography>
            {result.model && (
              <Typography variant="body2" color="text.secondary" sx={{ mb: 2 }}>
                Model: {result.model}. Scores run from 0 (unrelated) to 3 (central).
              </Typography>
            )}
            <TableContainer sx={{ maxHeight: 600 }}>
              <Table size="small" stickyHeader aria-label="Tag scores">
                <TableHead>
                  <TableRow>
                    <TableCell>Tag</TableCell>
                    <TableCell align="right">Score</TableCell>
                    <TableCell align="right">Confidence</TableCell>
                    <TableCell>Currently tagged</TableCell>
                  </TableRow>
                </TableHead>
                <TableBody>
                  {scores.map((score) => (
                    <TableRow key={score.key}>
                      <TableCell>{score.label}</TableCell>
                      <TableCell align="right">{score.score.toFixed(2)}</TableCell>
                      <TableCell align="right">
                        {score.confidence === null ? "—" : score.confidence.toFixed(2)}
                      </TableCell>
                      <TableCell>{score.current ? "Yes" : "No"}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </TableContainer>
          </Box>
        )}
      </Paper>
    </Container>
  );
}

export default function LabelPage() {
  const loaderData = useRouteLoaderData("root") as RootLoaderData | undefined;
  const links = loaderData?.links ?? [];
  return (
    <Suspense fallback={<Loading message="Loading current tags..." />}>
      <Await resolve={links}>
        {(loadedLinks: LinkRecord[]) => <LabelExperience links={loadedLinks} />}
      </Await>
    </Suspense>
  );
}

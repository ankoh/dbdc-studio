// The diagram of a property graph: its vertex labels in a row, the edges between two neighbours as arrows between
// them, an edge from a label to itself as a loop below the label. Other edges are listed below the row. HTML, not
// SVG: the row wraps on a phone and the text keeps its size.
import * as React from 'react';
import * as styles from './graph_diagram.module.css';

import type { GraphEdge, GraphVertex } from './catalog_data.js';

export function GraphDiagram(props: { vertices: GraphVertex[]; edges: GraphEdge[] }): React.ReactElement {
    const { vertices, edges } = props;
    const between = (a: string, b: string) => edges.filter(edge =>
        (edge.source.label === a && edge.destination.label === b) || (edge.source.label === b && edge.destination.label === a));
    const neighbours = new Set<GraphEdge>();
    vertices.forEach((vertex, i) => {
        if (i > 0) between(vertices[i - 1].label, vertex.label).forEach(edge => neighbours.add(edge));
    });
    const loops = edges.filter(edge => edge.source.label === edge.destination.label);
    const others = edges.filter(edge => !neighbours.has(edge) && !loops.includes(edge));
    return (
        <figure className={styles.diagram} aria-label="The labels of the graph and the edges between them">
            <div className={styles.row}>
                {vertices.map((vertex, i) => (
                    <React.Fragment key={vertex.label}>
                        {i > 0 && (
                            <div className={styles.edges}>
                                {between(vertices[i - 1].label, vertex.label).map(edge => (
                                    <div key={edge.label} className={styles.edge}>
                                        <span className={styles.edge_label}>{edge.label}</span>
                                        <span className={edge.source.label === vertex.label ? styles.arrow_back : styles.arrow} aria-hidden="true" />
                                    </div>
                                ))}
                            </div>
                        )}
                        <div className={styles.vertex_column}>
                            <div className={styles.vertex}>
                                <span className={styles.vertex_label}>{vertex.label}</span>
                                <span className={styles.vertex_table}>{vertex.table.split('.').pop()}</span>
                            </div>
                            {loops.filter(edge => edge.source.label === vertex.label).map(edge => (
                                <div key={edge.label} className={styles.loop}>
                                    <span aria-hidden="true">↻</span> {edge.label}
                                </div>
                            ))}
                        </div>
                    </React.Fragment>
                ))}
            </div>
            {others.length > 0 && (
                <ul className={styles.others}>
                    {others.map(edge => (
                        <li key={edge.label}>{edge.source.label} <span className={styles.edge_label}>{edge.label}</span> → {edge.destination.label}</li>
                    ))}
                </ul>
            )}
        </figure>
    );
}
